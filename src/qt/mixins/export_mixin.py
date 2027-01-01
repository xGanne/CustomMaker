"""
ExportMixin — exportação e upload em lote.

Responsabilidades:
  • Salvar todas as imagens (ou apenas a atual) com bordas/animações aplicadas
  • Gerar arquivo ZIP das imagens processadas
  • Upload para ImgChest e geração do comando Mudae
  • Helpers de formatação e exibição de resultados de operações em lote
"""
import os

from src.core.file_sizes import format_bytes, size_summary, warn_limit_bytes


from src.core import mudae as _mudae
from src.core.mudae import DISCORD_MESSAGE_LIMIT  # noqa: F401 (reexportado)


# Pasta temporária das imagens coladas (Ctrl+V)
PASTE_FOLDER_NAME = "CustomMakerPaste"


class ExportMixin:

    # ── Helpers de formatação ──────────────────────────────────────────────

    @staticmethod
    def _format_count(label, value):
        return f"{label}: {int(value or 0)}"

    @staticmethod
    def _format_path(label, path):
        return f"{label}: {path}" if path else None

    @staticmethod
    def _format_skipped(result):
        skipped = result.get("skipped") or []
        if not skipped:
            return None
        names = ", ".join(skipped[:5])
        suffix = "..." if len(skipped) > 5 else ""
        return f"Puladas (sem enquadramento possível): {len(skipped)} — {names}{suffix}"

    def _show_result_summary(self, title, lines, warning=False):
        message = "\n".join(line for line in lines if line)
        if warning:
            self.show_warning(title, message)
        else:
            self.show_info(title, message)

    @staticmethod
    def _format_sizes(result):
        """'Tamanho: 31,4 MB no total · maior 4,1 MB (nome.gif)'."""
        total, largest = size_summary(result.get("sizes") or {})
        if not largest:
            return None
        return (
            f"Tamanho: {format_bytes(total)} no total · maior "
            f"{format_bytes(largest[1])} ({os.path.basename(largest[0])})"
        )

    def _mark_work_exported(self, result):
        """M2: exportação bem-sucedida zera o aviso de 'trabalho não exportado'."""
        if not result.get("cancelled") and not result.get("errors"):
            self.editor_state.image_dirty.clear()

    # ── Exportação ────────────────────────────────────────────────────────

    def save_current_image(self):
        """M12: exporta apenas a imagem selecionada (Ctrl+Shift+S)."""
        if not self.current_path:
            self.show_warning("Salvar", "Nenhuma imagem selecionada.")
            return
        is_anim = self.editor_state.animation_type != "Nenhuma"
        ext = ".gif" if is_anim else ".png"
        suggested = os.path.splitext(os.path.basename(self.current_path))[0] + f"_custom{ext}"
        filter_text = "GIF (*.gif)" if is_anim else "PNG (*.png)"
        file_path = self.choose_save_file("Salvar imagem atual", filter_text, suggested_name=suggested)
        if not file_path:
            return
        source_path = self.current_path
        batch = self.batch_controller.frozen()

        def task_fn(_cancel_event, on_progress):
            if on_progress:
                on_progress(0, 1, "Exportando imagem atual...")
            result = batch.save_single_image(source_path, file_path)
            if on_progress:
                on_progress(1, 1, "Concluído.")
            return result

        def on_done(result):
            if result.get("status") == "success":
                self.show_status(f"Imagem exportada: {file_path}")
            else:
                self.show_error("Salvar", result.get("error") or "Falha ao exportar a imagem.")

        self.run_task("qt_save_current_image", "Exportando imagem", task_fn, on_done=on_done)

    def save_all_images(self):
        if not self.editor_state.image_list:
            self.show_warning("Salvar", "Nenhuma imagem carregada.")
            return
        target_dir = self.choose_directory("Selecione a pasta para salvar")
        if not target_dir:
            return

        batch = self.batch_controller.frozen()

        def task_fn(cancel_event, on_progress):
            return batch.save_all_images(
                target_dir,
                progress_callback=on_progress,
                cancel_event=cancel_event,
            )

        def on_done(result):
            self._mark_work_exported(result)
            lines = [
                "Exportação concluída.",
                self._format_count("Processadas", result.get("processed")),
                self._format_count("Erros", result.get("errors")),
                self._format_skipped(result),
                self._format_sizes(result),
                self._format_path("Destino", result.get("target_dir") or target_dir),
            ]
            self._show_result_summary(
                "Salvar",
                lines,
                warning=bool(result.get("errors") or result.get("skipped")),
            )

        self.run_task(
            "qt_save_all_images",
            "Salvando imagens",
            task_fn,
            on_done=on_done,
            maximum=max(1, len(self.editor_state.image_list)),
        )

    def save_zip(self):
        if not self.editor_state.image_list:
            self.show_warning("ZIP", "Nenhuma imagem carregada.")
            return
        file_path = self.choose_save_file("Salvar ZIP", "Arquivos ZIP (*.zip)")
        if not file_path:
            return

        batch = self.batch_controller.frozen()

        def task_fn(cancel_event, on_progress):
            return batch.save_zip(
                file_path,
                progress_callback=on_progress,
                cancel_event=cancel_event,
            )

        def on_done(result):
            self._mark_work_exported(result)
            lines = [
                "ZIP gerado com sucesso.",
                self._format_count("Arquivos escritos", result.get("written")),
                self._format_count("Processadas", result.get("processed")),
                self._format_count("Erros", result.get("errors")),
                self._format_skipped(result),
                self._format_sizes(result),
                self._format_path("Arquivo", result.get("zip_path") or file_path),
            ]
            self._show_result_summary(
                "ZIP",
                lines,
                warning=bool(result.get("errors") or result.get("skipped")),
            )

        self.run_task(
            "qt_save_zip",
            "Gerando ZIP",
            task_fn,
            on_done=on_done,
            maximum=max(1, len(self.editor_state.image_list)),
        )

    def upload_to_imgchest(self):
        if not self.editor_state.image_list:
            self.show_warning("Upload", "Nenhuma imagem carregada.")
            return
        if not self.ensure_imgchest_token():
            return
        from src.qt.compat import QInputDialog
        album_title, ok = QInputDialog.getText(
            self, "Upload ImgChest", "Título do álbum / custom:", text=self.suggested_album_title()
        )
        if not ok:
            return
        album_title = album_title.strip() or "CustomMaker"

        batch = self.batch_controller.frozen()
        paths = list(batch._image_list())

        def task_fn(cancel_event, on_progress):
            prepared = batch.prepare_upload(progress_callback=on_progress, cancel_event=cancel_event)
            if cancel_event.is_set():
                batch.discard_prepared(prepared)  # on_done não vai rodar: não deixa a pasta para trás
            return prepared

        def on_done(prepared):
            # as customs já estão renderizadas: o tamanho vem dos próprios
            # arquivos, sem codificar duas vezes; a pergunta é feita aqui, na
            # GUI thread, e o upload envia exatamente esses arquivos
            if prepared.get("cancelled"):
                return
            if not self._window_alive():
                batch.discard_prepared(prepared)
                return
            limit = warn_limit_bytes(self.app_config)
            over = [
                {"path": path, "bytes": size}
                for path, size in (prepared.get("sizes") or {}).items()
                if limit is not None and size > limit
            ]
            choice = self._ask_oversized_upload(over, limit) if over else "send"
            if choice == "send":
                self._start_upload(batch, prepared, album_title, len(paths))
                return
            batch.discard_prepared(prepared)
            if choice == "review":
                self.open_review(
                    paths,
                    summary=f"{len(over)} custom(s) acima de {format_bytes(limit)} — ajuste e envie de novo.",
                    measure=True,
                )

        self.run_task(
            "qt_upload_prepare", "Preparando customs", task_fn, on_done=on_done, maximum=max(1, len(paths))
        )

    def _ask_oversized_upload(self, over, limit):
        """'send', 'review' ou 'cancel'."""
        from src.qt.compat import QMessageBox
        names = "\n".join(
            f"• {os.path.basename(r['path'])} — {format_bytes(r['bytes'])}" for r in over[:8]
        )
        more = f"\n… e mais {len(over) - 8}" if len(over) > 8 else ""
        box = QMessageBox(self)
        box.setIcon(QMessageBox.Warning)
        box.setWindowTitle("Upload")
        box.setText(f"{len(over)} custom(s) passam de {format_bytes(limit)}. Enviar mesmo assim?")
        box.setInformativeText(names + more + "\n\nO limite fica em Configurações › Exportação.")
        review = box.addButton("Revisar", QMessageBox.ActionRole)
        send = box.addButton("Enviar", QMessageBox.AcceptRole)
        box.addButton("Cancelar", QMessageBox.RejectRole)
        box.exec()
        clicked = box.clickedButton()
        return "send" if clicked is send else "review" if clicked is review else "cancel"

    def _start_upload(self, batch, prepared, album_title, total):
        def task_fn(cancel_event, on_progress):
            return batch.upload_prepared(
                prepared,
                album_title,
                progress_callback=on_progress,
                cancel_event=cancel_event,
            )

        def on_done(result):
            self._mark_work_exported(result)
            links = result.get("links") or []
            lines = [self.upload_summary(len(links), total), self._format_skipped(result)]
            self.show_upload_result(
                album_title, links, "\n".join(line for line in lines if line), errors=result.get("errors") or [],
            )

        self.run_task(
            "qt_upload_imgchest",
            "Enviando para ImgChest",
            task_fn,
            on_done=on_done,
            maximum=max(1, total),
        )

    def ensure_imgchest_token(self):
        """True se dá para enviar. Sem token, avisa e leva ao campo nas
        Configurações; salvando ali, o envio segue de onde parou."""
        if getattr(self.uploader, "api_token", None) or self.uploader.reload_token():
            return True
        from src.qt.compat import QMessageBox

        box = QMessageBox(self)
        box.setIcon(QMessageBox.Warning)
        box.setWindowTitle("Upload")
        box.setText("Falta o token do ImgChest.")
        box.setInformativeText("Cole o seu token em Configurações › Exportação. O envio continua em seguida.")
        open_button = box.addButton("Configurar", QMessageBox.AcceptRole)
        box.addButton(QMessageBox.Close)
        box.exec()
        if box.clickedButton() is not open_button:
            return False
        self._open_settings(imgchest_token=True)
        return bool(self.uploader.api_token)

    # comandos do Mudae vivem no core (usados também pelo modo --batch)
    mudae_command = staticmethod(_mudae.mudae_command)
    mudae_commands = staticmethod(_mudae.mudae_commands)

    def suggested_album_title(self):
        """Título já preenchido ao enviar: a última busca do Danbooru, senão a pasta das imagens."""
        name = _mudae.suggest_title(self.online_tab._active_query_label)
        if not name and self.editor_state.image_list:
            folder = os.path.basename(os.path.dirname(self.editor_state.image_list[0]))
            if folder != PASTE_FOLDER_NAME:  # imagem colada: a pasta é do app, não diz nada
                name = folder if " " in folder else _mudae.suggest_title(folder)
        return name or "CustomMaker"

    @staticmethod
    def upload_summary(sent, total):
        if not sent:
            return "Nenhuma custom foi enviada."
        if sent < total:
            return f"{sent} de {total} customs enviadas ao ImgChest."
        return "1 custom enviada ao ImgChest." if sent == 1 else f"{sent} customs enviadas ao ImgChest."

    def show_upload_result(self, title, links, summary, errors=(), review_paths=None):
        """Janela única do fim do envio: resumo, comando (a primeira parte já vai
        copiada) e erros. `review_paths` mostra o botão que abre a revisão delas."""
        from src.qt.compat import (
            QDialog, QGridLayout, QGuiApplication, QHBoxLayout, QLabel, QPlainTextEdit, QPushButton, QVBoxLayout,
        )
        commands = self.mudae_commands(title, links)
        dialog = QDialog(self)
        dialog.setWindowTitle("Envio ao ImgChest")
        dialog.resize(560, 440 if commands else 280)
        layout = QVBoxLayout(dialog)

        summary_label = QLabel(summary)
        summary_label.setWordWrap(True)
        layout.addWidget(summary_label)

        dialog.copy_buttons = []
        if commands:
            dialog.copied_label = QLabel()
            dialog.copied_label.setWordWrap(True)
            layout.addWidget(dialog.copied_label)
            text = QPlainTextEdit("\n\n".join(commands))
            text.setReadOnly(True)
            layout.addWidget(text, 3)

            def copy_part(index):
                QGuiApplication.clipboard().setText(commands[index])
                if len(commands) == 1:
                    message = "Comando copiado. É só colar no Discord."
                else:
                    message = (
                        f"Parte {index + 1} de {len(commands)} copiada. O comando não cabe em uma mensagem "
                        "do Discord: cole uma parte de cada vez."
                    )
                dialog.copied_label.setText(message)

            grid = QGridLayout()
            for index in range(len(commands)):
                label = "Copiar comando" if len(commands) == 1 else f"Copiar parte {index + 1}/{len(commands)}"
                button = QPushButton(label)
                button.clicked.connect(lambda _checked=False, index=index: copy_part(index))
                grid.addWidget(button, index // 4, index % 4)
                dialog.copy_buttons.append(button)
            layout.addLayout(grid)
            copy_part(0)

        if errors:
            layout.addWidget(QLabel(f"Erros ({len(errors)}):"))
            dialog.errors_text = QPlainTextEdit("\n".join(str(error) for error in errors))
            dialog.errors_text.setReadOnly(True)
            layout.addWidget(dialog.errors_text, 1)

        footer = QHBoxLayout()
        footer.addStretch(1)
        if review_paths:
            review = QPushButton("Revisar customs")
            review.setProperty("class", "secondary")
            review.clicked.connect(lambda: self.open_review(review_paths))
            footer.addWidget(review)
        close = QPushButton("Fechar")
        close.setProperty("class", "secondary")
        close.clicked.connect(dialog.close)
        footer.addWidget(close)
        layout.addLayout(footer)
        dialog.show()
        return dialog
