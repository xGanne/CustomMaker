import concurrent.futures
import logging
from collections import OrderedDict
from io import BytesIO

from PIL import Image

from src.core.cache_manager import CacheManager
from src.qt.compat import QT_AVAILABLE, qt_unavailable_error
from src.qt.theme import tokens
from src.qt.worker_signal import WorkerSignal

if QT_AVAILABLE:
    from src.qt.compat import (
        QAbstractItemView,
        QColor,
        QIcon,
        QListView,
        QListWidget,
        QListWidgetItem,
        QMenu,
        QPixmap,
        QSize,
        QStyledItemDelegate,
        Qt,
        Signal,
    )


logger = logging.getLogger(__name__)


# M5: cor do filete lateral de cada card por classificação do Danbooru
RATING_COLORS = {
    "g": "#1FA971",  # geral
    "s": "#E5C84A",  # sensível
    "q": "#E7863D",  # questionável
    "e": "#D94B5E",  # explícito
}
RATING_LABELS = {"g": "Geral", "s": "Sensível", "q": "Questionável", "e": "Explícito"}


def rating_color(post):
    """Cor hex do rating do post, ou None quando desconhecido."""
    if not isinstance(post, dict):
        return None
    return RATING_COLORS.get(str(post.get("rating") or "").lower())


class DanbooruSelectionState:
    def __init__(self):
        self.selected_post_ids = set()
        self.selected_posts_details = {}

    def clear(self):
        self.selected_post_ids.clear()
        self.selected_posts_details.clear()


if QT_AVAILABLE:
    class _RatingStripeDelegate(QStyledItemDelegate):
        """M5: desenha um filete colorido na borda esquerda do card — a triagem
        por rating fica visual em vez de depender da letra no texto."""

        STRIPE_WIDTH = 4

        def paint(self, painter, option, index):
            super().paint(painter, option, index)
            color = rating_color(index.data(Qt.UserRole))
            if not color:
                return
            rect = option.rect
            painter.save()
            painter.setRenderHint(painter.RenderHint.Antialiasing)
            painter.setPen(Qt.NoPen)
            painter.setBrush(QColor(color))
            painter.drawRoundedRect(
                rect.left() + 1,
                rect.top() + 4,
                self.STRIPE_WIDTH,
                max(0, rect.height() - 8),
                2,
                2,
            )
            painter.restore()


    class DanbooruResultsGrid(QListWidget):
        selection_count_changed = Signal(int)
        image_open_requested = Signal(object)
        image_import_requested = Signal(object)  # A2: double-click to import

        def __init__(self, app_config, client, parent=None, selection_state=None, imported_lookup=None):
            super().__init__(parent)
            # post_id -> arquivo local, se o post já foi importado (marca o card)
            self.imported_lookup = imported_lookup
            self.app_config = app_config
            self.client = client
            self.selection_state = selection_state or DanbooruSelectionState()
            self.posts = []
            self._generation = 0
            self._syncing_selection = False
            self._executor = concurrent.futures.ThreadPoolExecutor(
                max_workers=self._resolve_config_int("max_workers", 4, minimum=2, maximum=8),
                thread_name_prefix="qt_thumb",
            )
            self._memory_limit_bytes = (
                self._resolve_config_int("thumbnail_memory_cache_mb", 64, minimum=8, maximum=2048) * 1024 * 1024
            )
            self._memory_cache = OrderedDict()
            self._memory_cache_bytes = 0
            self._disk_cache = CacheManager(max_disk_size_mb=self._resolve_config_int("thumbnail_disk_cache_mb", 512))

            self.setViewMode(QListView.IconMode)
            self.setResizeMode(QListView.Adjust)
            self.setMovement(QListView.Static)
            self.setSpacing(6)
            # Cards compactos: no painel lateral (~440px) cards de 200x230 só
            # cabiam 2 por linha e nem uma linha inteira aparecia na altura.
            self.setIconSize(QSize(132, 132))
            self.setGridSize(QSize(150, 182))
            self.setWordWrap(True)
            self.setSelectionMode(QAbstractItemView.MultiSelection)
            self.setItemDelegate(_RatingStripeDelegate(self))
            self.itemSelectionChanged.connect(self._sync_selection_state)
            self.itemDoubleClicked.connect(self._on_double_click)  # A2
            self.setContextMenuPolicy(Qt.CustomContextMenu)
            self.customContextMenuRequested.connect(self._show_context_menu)
            # as threads de miniatura emitem numa ponte que sobrevive à grade
            # (fechar a galeria expandida no meio do carregamento corrompia o heap)
            self._thumbnail_signal = WorkerSignal()
            self._thumbnail_signal.ready.connect(self._on_thumbnail_ready)
            self._placeholder_text = (
                "Nenhuma busca executada\n\n"
                "Digite uma tag acima e clique em Buscar"
            )

        # ── Estado vazio desenhado no centro da área ───────────────────────

        def set_placeholder_text(self, text):
            self._placeholder_text = text
            self.viewport().update()

        def paintEvent(self, event):
            super().paintEvent(event)
            if self.count() > 0 or not self._placeholder_text:
                return
            from src.qt.compat import QColor, QPainter
            painter = QPainter(self.viewport())
            painter.setPen(QColor(tokens()["text_muted"]))
            painter.drawText(
                self.viewport().rect(),
                Qt.AlignCenter,
                self._placeholder_text,
            )
            painter.end()

        def close(self):
            self._executor.shutdown(wait=False, cancel_futures=True)
            while self._memory_cache:
                _, image = self._memory_cache.popitem(last=False)
                try:
                    image.close()
                except Exception:
                    pass

        def _sync_selection_state(self):
            if self._syncing_selection:
                return
            for index in range(self.count()):
                item = self.item(index)
                post = item.data(Qt.UserRole)
                if not post:
                    continue
                post_id = post.get("id")
                if post_id is None:
                    continue
                if item.isSelected():
                    self.selection_state.selected_post_ids.add(post_id)
                    self.selection_state.selected_posts_details[post_id] = post
                else:
                    self.selection_state.selected_post_ids.discard(post_id)
                    self.selection_state.selected_posts_details.pop(post_id, None)
            self.selection_count_changed.emit(len(self.selection_state.selected_post_ids))

        def _resolve_config_int(self, key, default, minimum=None, maximum=None):
            value = self.app_config.get(key, default) if self.app_config else default
            try:
                value = int(value)
            except (TypeError, ValueError):
                value = default
            if minimum is not None:
                value = max(minimum, value)
            if maximum is not None:
                value = min(maximum, value)
            return value

        @staticmethod
        def _estimate_bytes(image):
            try:
                channels = len(image.getbands())
            except Exception:
                channels = 4
            return max(1, image.width * image.height * channels)

        def _remember_memory(self, url, image):
            if url in self._memory_cache:
                existing = self._memory_cache.pop(url)
                self._memory_cache_bytes -= self._estimate_bytes(existing)
                try:
                    existing.close()
                except Exception:
                    pass
            cached = image.copy()
            self._memory_cache[url] = cached
            self._memory_cache_bytes += self._estimate_bytes(cached)
            while self._memory_cache_bytes > self._memory_limit_bytes and self._memory_cache:
                _, evicted = self._memory_cache.popitem(last=False)
                self._memory_cache_bytes = max(0, self._memory_cache_bytes - self._estimate_bytes(evicted))
                try:
                    evicted.close()
                except Exception:
                    pass

        def _get_memory_copy(self, url):
            cached = self._memory_cache.get(url)
            if cached is None:
                return None
            image = self._memory_cache.pop(url)
            self._memory_cache[url] = image
            return image.copy()

        def _placeholder_pixmap(self):
            """Card "carregando": um placeholder transparente fazia a grade
            parecer vazia enquanto os thumbnails baixavam."""
            from src.qt.compat import QColor, QPainter
            size = self.iconSize()
            pixmap = QPixmap(size)
            pixmap.fill(Qt.transparent)
            painter = QPainter(pixmap)
            painter.setRenderHint(QPainter.Antialiasing)
            painter.setPen(Qt.NoPen)
            painter.setBrush(QColor(tokens()["surface_elevated"]))
            painter.drawRoundedRect(0, 0, size.width(), size.height(), 8, 8)
            painter.end()
            return pixmap

        @staticmethod
        def _build_item_text(post):
            """A1: show id, rating, score and dimensions."""
            post_id = post.get("id", "?")
            rating = post.get("rating", "?")
            score = post.get("score")
            width = post.get("image_width")
            height = post.get("image_height")

            line1 = f"#{post_id}  {rating}"
            parts = []
            if score is not None:
                parts.append(f"⭐{score}")
            if width and height:
                parts.append(f"{width}×{height}")
            line2 = "  ".join(parts) if parts else ""
            return f"{line1}\n{line2}" if line2 else line1

        def display_loading(self):
            self._generation += 1
            self._syncing_selection = True
            self.clear()
            self._syncing_selection = False
            self.set_placeholder_text("Carregando resultados...")

        def display_posts(self, posts):
            self._generation += 1
            generation = self._generation
            self.posts = posts or []
            self._syncing_selection = True
            self.clear()

            if not self.posts:
                self._syncing_selection = False
                self.set_placeholder_text(
                    "Nenhum resultado encontrado\n\n"
                    "Tente outras tags ou ajuste os filtros"
                )
                self.selection_count_changed.emit(len(self.selection_state.selected_post_ids))
                return

            for post in self.posts:
                preview_url = (
                    post.get("preview_file_url")
                    or post.get("preview_url")
                    or post.get("file_url")
                    or post.get("large_file_url")
                )
                item = QListWidgetItem(QIcon(self._placeholder_pixmap()), self._build_item_text(post))
                item.setData(Qt.UserRole, post)
                self._decorate_item(item, post)
                self.addItem(item)
                if post.get("id") in self.selection_state.selected_post_ids:
                    item.setSelected(True)
                if preview_url:
                    self._queue_thumbnail_load(item, preview_url, generation)
            self._syncing_selection = False
            self._sync_selection_state()

        def _decorate_item(self, item, post):
            """Texto e tooltip do card, com a marca de "já importado"."""
            rating_label = RATING_LABELS.get(str(post.get("rating") or "").lower())
            tags_tip = (post.get("tag_string", "") or "").replace(" ", ", ")
            tooltip = f"Classificação: {rating_label}\n{tags_tip}" if rating_label else tags_tip
            text = self._build_item_text(post)
            imported = self.imported_lookup(post.get("id")) if self.imported_lookup else None
            if imported:
                first, _, rest = text.partition("\n")
                text = f"{first}  ✓ importado" + (f"\n{rest}" if rest else "")
                tooltip = f"Já importado: {imported}\n\n{tooltip}"
            item.setText(text)
            item.setToolTip(tooltip)

        def refresh_imported_marks(self):
            """Atualiza as marcas de "já importado" sem recarregar a grade."""
            for index in range(self.count()):
                item = self.item(index)
                post = item.data(Qt.UserRole) if item else None
                if post:
                    self._decorate_item(item, post)

        def _load_thumbnail_image(self, url):
            memory = self._get_memory_copy(url)
            if memory is not None:
                return memory

            data = self._disk_cache.get(url)
            if not data:
                data = self.client.download_image(url)
                if data:
                    self._disk_cache.set(url, data)
            if not data:
                return None

            with Image.open(BytesIO(data)) as img:
                thumb = img.convert("RGBA")
                thumb.thumbnail((180, 180), Image.LANCZOS)
                prepared = thumb.copy()

            self._remember_memory(url, prepared)
            return prepared

        def _queue_thumbnail_load(self, item, url, generation):
            future = self._executor.submit(self._load_thumbnail_image, url)
            signal = self._thumbnail_signal

            def on_done(done_future):
                try:
                    thumb = done_future.result()
                except Exception as exc:
                    logger.debug("Falha ao carregar thumbnail %s: %s", url, exc)
                    thumb = None
                signal.ready.emit((generation, item, thumb))

            future.add_done_callback(on_done)

        def _on_thumbnail_ready(self, payload):
            self._apply_thumbnail(*payload)

        def _apply_thumbnail(self, generation, item, thumb):
            if generation != self._generation or thumb is None:
                if thumb is not None:
                    try:
                        thumb.close()
                    except Exception:
                        pass
                return
            from src.qt.pixmap_utils import pil_to_qpixmap
            item.setIcon(QIcon(pil_to_qpixmap(thumb)))
            try:
                thumb.close()
            except Exception:
                pass

        def get_selected_items(self):
            return list(self.selection_state.selected_posts_details.values())

        def clear_selection(self):
            self.selection_state.clear()
            self._syncing_selection = True
            super().clearSelection()
            self._syncing_selection = False
            self.selection_count_changed.emit(0)

        def refresh_selection(self):
            """Mostra a seleção compartilhada com a galeria, sem recriar os cards."""
            self._syncing_selection = True
            for i in range(self.count()):
                item = self.item(i)
                post = item.data(Qt.UserRole)
                item.setSelected(bool(post) and post.get("id") in self.selection_state.selected_post_ids)
            self._syncing_selection = False
            self.selection_count_changed.emit(len(self.selection_state.selected_post_ids))

        def select_all_on_page(self):
            """A3: select every selectable item on the current page."""
            self._syncing_selection = True
            for i in range(self.count()):
                item = self.item(i)
                if item and (item.flags() & Qt.ItemIsSelectable):
                    item.setSelected(True)
            self._syncing_selection = False
            self._sync_selection_state()

        def select_posts_by_id(self, post_ids):
            """Marca (sem desmarcar o resto) os itens cujo post['id'] está no
            conjunto dado — usado pela auto-seleção por pontuação."""
            ids = set(post_ids)
            if not ids:
                return
            self._syncing_selection = True
            for i in range(self.count()):
                item = self.item(i)
                post = item.data(Qt.UserRole) if item else None
                if post and post.get("id") in ids:
                    item.setSelected(True)
            self._syncing_selection = False
            self._sync_selection_state()

        def select_posts(self, posts):
            """Marca posts desta página e de outras (o Auto procura em várias):
            os de outras páginas entram direto na seleção, que sobrevive à troca
            de página — aparecem marcados ao navegar e o Importar os inclui."""
            for post in posts:
                post_id = post.get("id")
                if post_id is not None:
                    self.selection_state.selected_post_ids.add(post_id)
                    self.selection_state.selected_posts_details[post_id] = post
            # na página atual, marca os itens (e não desmarca nada)
            self.select_posts_by_id([post.get("id") for post in posts])
            self.selection_count_changed.emit(len(self.selection_state.selected_post_ids))

        def _on_double_click(self, item):
            """A2: double-click imports the post directly."""
            post = item.data(Qt.UserRole)
            if post:
                self.image_import_requested.emit(post)

        def _show_context_menu(self, pos):
            item = self.itemAt(pos)
            if item is None:
                return
            post = item.data(Qt.UserRole)
            if not post:
                return
            menu = QMenu(self)
            import_action = menu.addAction("Importar para Lista")
            open_action = menu.addAction("Abrir em Tela Cheia")
            chosen = menu.exec(self.mapToGlobal(pos))
            if chosen == import_action:
                self.image_import_requested.emit(post)
            elif chosen == open_action:
                self.image_open_requested.emit(post)
else:
    class DanbooruResultsGrid:
        def __init__(self, *_args, **_kwargs):
            raise qt_unavailable_error()
