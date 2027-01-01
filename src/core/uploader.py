import contextlib
import logging
import mimetypes
import os
import time
from typing import List, Tuple

from dotenv import dotenv_values

from src.config.settings import IMG_CHEST_API_TOKEN, UPLOAD_BATCH_SIZE


# .env onde as Configurações gravam o token
from src.core.env_file import ENV_FILE  # noqa: E402

IMG_CHEST_TOKEN_KEY = "IMG_CHEST_API_TOKEN"


logger = logging.getLogger(__name__)


# Valor escrito no .env criado automaticamente — não é um token real (F6)
_PLACEHOLDER_TOKENS = {"seu_token_aqui"}


def normalize_token(token):
    """Token sem espaços, ou None se estiver vazio ou for só o modelo do .env."""
    token = (token or "").strip()
    if not token or token.lower() in _PLACEHOLDER_TOKENS:
        return None
    return token


class ImgChestUploader:
    def __init__(self, api_token=None, session=None):
        self.api_token = normalize_token(api_token) or normalize_token(IMG_CHEST_API_TOKEN)
        self._session = session  # sem sessão: criada no primeiro envio (ver session)

    @property
    def session(self):
        """Criada no primeiro uso: importar o requests custava ~0,7 s na abertura."""
        if self._session is None:
            import requests
            self._session = requests.Session()
        return self._session

    @session.setter
    def session(self, value):
        self._session = value

    def reload_token(self, env_file=None):
        """Relê o token do .env, sem reiniciar o app. Sem token no arquivo, mantém o atual."""
        env_file = env_file or ENV_FILE
        token = None
        if os.path.exists(env_file):
            token = normalize_token(dotenv_values(env_file).get(IMG_CHEST_TOKEN_KEY))
        if token:
            self.api_token = token
        return self.api_token

    @staticmethod
    def _guess_content_type(filename: str) -> str:
        extension_map = {
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".gif": "image/gif",
            ".webp": "image/webp",
            ".mp4": "video/mp4",
        }
        lower_name = str(filename or "").lower()
        for ext, mime in extension_map.items():
            if lower_name.endswith(ext):
                return mime

        guessed, _ = mimetypes.guess_type(filename)
        return guessed or "application/octet-stream"

    @staticmethod
    def _is_retryable_http_status(status_code: int) -> bool:
        if status_code in {408, 425, 429}:
            return True
        return 500 <= status_code <= 599

    def upload_images(
        self,
        images_data,
        album_title,
        privacy="hidden",
        progress_callback=None,
        retries=2,
        cancel_event=None,
    ) -> Tuple[List[str], List[str]]:
        """
        Uploads images to ImgChest.
        images_data: List[{'path': str, 'filename': str}]
        progress_callback: function(current, total, status_message)
        Returns: (uploaded_links, errors)
        """
        if not self.api_token:
            raise ValueError(
                "Token da API ImgChest não configurado. "
                "Cole o seu em Configurações › Exportação."
            )

        headers = {"Authorization": f"Bearer {self.api_token}"}
        total_images = len(images_data)
        if total_images == 0:
            return [], []

        try:
            batch_size = min(max(1, int(UPLOAD_BATCH_SIZE)), 20)
        except (ValueError, TypeError):
            batch_size = 20

        all_uploaded_links: List[str] = []
        errors: List[str] = []
        total_processed = 0
        total_batches = (total_images + batch_size - 1) // batch_size

        for i in range(0, total_images, batch_size):
            if cancel_event and cancel_event.is_set():
                errors.append("Upload cancelado pelo usuário.")
                break

            batch_num = (i // batch_size) + 1
            batch_items = images_data[i : min(i + batch_size, total_images)]

            if progress_callback:
                progress_callback(total_processed, total_images, f"Enviando lote {batch_num}/{total_batches}...")

            try:
                title_part = f"{album_title} (Part {batch_num})" if total_batches > 1 else album_title
                if len(title_part) < 3:
                    title_part = f"Upload_{batch_num}"

                # sem "anonymous": o ImgChest desativou uploads anônimos (HTTP 403
                # "Anonymous uploads are currently disabled"); o post fica na
                # conta do token, ainda oculto ("hidden": só quem tem o link vê)
                payload = {
                    "title": title_part,
                    "privacy": privacy,
                    "nsfw": "1",
                }

                batch_uploaded = False
                last_exc = None

                for attempt in range(retries + 1):
                    if cancel_event and cancel_event.is_set():
                        errors.append(f"Lote {batch_num}: cancelado pelo usuário.")
                        batch_uploaded = True
                        break

                    files_payload = []
                    try:
                        with contextlib.ExitStack() as stack:
                            for item in batch_items:
                                f = stack.enter_context(open(item["path"], "rb"))
                                filename = item["filename"]
                                content_type = item.get("content_type") or self._guess_content_type(filename)
                                files_payload.append(("images[]", (filename, f, content_type)))

                            response = self.session.post(
                                "https://api.imgchest.com/v1/post",
                                headers=headers,
                                files=files_payload,
                                data=payload,
                                timeout=120,
                            )

                        if response.status_code == 200:
                            try:
                                data = response.json()
                            except ValueError:
                                err = f"Lote {batch_num}: resposta não é JSON válido."
                                logger.warning("%s body=%s", err, response.text[:200])
                                errors.append(err)
                                batch_uploaded = True
                                break

                            images = (data.get("data") or {}).get("images") or []
                            batch_links = [img["link"] for img in images if "link" in img]
                            if batch_links:
                                all_uploaded_links.extend(batch_links)
                                batch_uploaded = True
                                break

                            err = f"Lote {batch_num}: upload aceito mas nenhum link retornado."
                            logger.warning("%s data=%s", err, data)
                            errors.append(err)
                            batch_uploaded = True
                            break

                        err = f"Lote {batch_num} falhou - HTTP {response.status_code}: {response.text[:200]}"
                        logger.error(err)
                        if not self._is_retryable_http_status(response.status_code):
                            errors.append(err)
                            batch_uploaded = True
                            break
                        last_exc = RuntimeError(err)
                    except Exception as exc:
                        last_exc = exc
                        logger.warning("Erro no lote %s tentativa %s/%s: %s", batch_num, attempt + 1, retries + 1, exc)

                    if attempt < retries:
                        time.sleep(1.0 * (attempt + 1))

                if not batch_uploaded and last_exc:
                    errors.append(f"Lote {batch_num}: {last_exc}")
            except Exception as exc:
                logger.exception("Excecao no lote %s: %s", batch_num, exc)
                errors.append(f"Lote {batch_num}: {exc}")
            finally:
                total_processed += len(batch_items)
                if progress_callback:
                    progress_callback(total_processed, total_images, "Processando...")

        return all_uploaded_links, errors
