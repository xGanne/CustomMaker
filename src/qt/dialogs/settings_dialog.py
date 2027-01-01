"""Dialog de configurações do CustomMaker."""
from src.config.settings import DEFAULT_THEME_VARIANT, THEME_LABELS
from src.qt.compat import QT_AVAILABLE, qt_unavailable_error
from src.qt.task_runner import QtTaskRunner
from src.qt.theme import tokens

if QT_AVAILABLE:
    from src.qt.compat import (
        QCheckBox,
        QComboBox,
        QDialog,
        QDialogButtonBox,
        QFormLayout,
        QHBoxLayout,
        QLabel,
        QLineEdit,
        QPushButton,
        QScrollArea,
        QSpinBox,
        QTabWidget,
        QTextEdit,
        QVBoxLayout,
        QWidget,
    )


# ai_mode salvo → nome na tela
AI_MODE_LABELS = {
    "safe": "Segura (descreve em texto)",
    "off": "Desligada",
    "provider_default": "Padrão do Gemini",
}


if QT_AVAILABLE:
    class SettingsDialog(QDialog):
        def __init__(self, app_config, parent=None):
            super().__init__(parent)
            self.app_config = app_config
            self.theme_changed = False
            self.imgchest_token_changed = False
            self._task_runner = QtTaskRunner(self)
            self.setWindowTitle("Configurações")
            self.resize(560, 600)
            self.setModal(True)

            layout = QVBoxLayout(self)
            tabs = self.tabs = QTabWidget()
            layout.addWidget(tabs, 1)

            tabs.addTab(self._page(self._build_appearance_tab()), "Aparência")
            tabs.addTab(self._page(self._build_ai_tab()), "IA")
            tabs.addTab(self._page(self._build_danbooru_tab()), "Danbooru")
            self._export_tab = self._page(self._build_export_tab())
            tabs.addTab(self._export_tab, "Exportação")
            tabs.addTab(self._page(self._build_performance_tab()), "Performance")

            buttons = QDialogButtonBox(QDialogButtonBox.Save | QDialogButtonBox.Cancel)
            buttons.accepted.connect(self._save)
            buttons.rejected.connect(self.reject)
            buttons.button(QDialogButtonBox.Cancel).setProperty("class", "secondary")
            layout.addWidget(buttons)

        def show_imgchest_token(self):
            """Abre já no campo do token (aviso de token ausente)."""
            self.tabs.setCurrentWidget(self._export_tab)
            self._imgchest_token.setFocus()

        # ── Aba Aparência (M7) ────────────────────────────────────────────

        def _build_appearance_tab(self):
            widget = QWidget()
            layout = QVBoxLayout(widget)
            form = QFormLayout()
            self._theme = QComboBox()
            for variant, label in THEME_LABELS.items():
                self._theme.addItem(label, variant)
            current = self.app_config.get("ui_theme_variant", DEFAULT_THEME_VARIANT)
            index = self._theme.findData(current)
            self._theme.setCurrentIndex(index if index >= 0 else 0)
            form.addRow("Tema:", self._theme)
            layout.addLayout(form)

            theme_note = QLabel("A troca de tema é aplicada ao reiniciar o programa.")
            theme_note.setWordWrap(True)
            theme_note.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px; margin-top: 8px;")
            layout.addWidget(theme_note)

            layout.addSpacing(12)
            self._auto_download_updates = QCheckBox("Baixar atualizações automaticamente")
            self._auto_download_updates.setChecked(bool(self.app_config.get("auto_download_updates", True)))
            layout.addWidget(self._auto_download_updates)
            update_note = QLabel(
                "A versão nova é baixada em segundo plano e só é instalada quando você "
                "clicar em Reiniciar para atualizar. Desligado, o app só avisa."
            )
            update_note.setWordWrap(True)
            update_note.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px;")
            layout.addWidget(update_note)
            layout.addStretch(1)
            return widget

        # ── Aba Exportação ────────────────────────────────────────────────

        def _build_export_tab(self):
            widget = QWidget()
            layout = QVBoxLayout(widget)
            form = QFormLayout()
            self._size_warn_mb = self._spin_field(round(self.app_config.get("export_size_warn_mb", 8.0) or 0), 0, 100)
            self._size_warn_mb.setSpecialValueText("Desligado")
            self._size_warn_mb.setSuffix(" MB")
            form.addRow("Avisar customs acima de:", self._size_warn_mb)
            layout.addLayout(form)
            note = QLabel(
                "Na Revisão (Calcular tamanhos) e antes do envio ao ImgChest, as customs "
                "maiores que este limite são destacadas. GIFs animados costumam ser os mais pesados."
            )
            note.setWordWrap(True)
            note.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px; margin-top: 8px;")
            layout.addWidget(note)

            layout.addSpacing(12)
            from src.core.env_file import read_env_values
            from src.core.uploader import IMG_CHEST_TOKEN_KEY, normalize_token
            token_form = QFormLayout()
            self._imgchest_token = QLineEdit(normalize_token(read_env_values().get(IMG_CHEST_TOKEN_KEY)) or "")
            self._imgchest_token.setEchoMode(QLineEdit.Password)
            self._imgchest_token.setPlaceholderText("cole aqui o token")
            token_form.addRow("Token do ImgChest:", self._imgchest_token)
            layout.addLayout(token_form)
            token_note = QLabel(
                "Necessário para enviar as customs. Pegue em imgchest.com › Settings › API. "
                "Fica salvo só neste computador e só é enviado ao ImgChest."
            )
            token_note.setWordWrap(True)
            token_note.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px;")
            layout.addWidget(token_note)
            layout.addStretch(1)
            return widget

        # ── Aba IA ────────────────────────────────────────────────────────

        def _build_ai_tab(self):
            widget = QWidget()
            layout = QVBoxLayout(widget)
            form = QFormLayout()

            self._ai_mode = QComboBox()
            for mode, label in AI_MODE_LABELS.items():
                self._ai_mode.addItem(label, mode)
            self._ai_mode.setCurrentIndex(max(0, self._ai_mode.findData(self.app_config.get("ai_mode", "safe"))))
            form.addRow("Modo da IA:", self._ai_mode)

            layout.addLayout(form)

            prompt_label = QLabel("Instrução base enviada ao Gemini antes do prompt do usuário:")
            prompt_label.setWordWrap(True)
            prompt_label.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px; margin-top: 8px;")
            self._ai_base_prompt = QTextEdit()
            self._ai_base_prompt.setMinimumHeight(120)
            self._ai_base_prompt.setPlainText(self.app_config.get("ai_base_prompt", ""))
            layout.addWidget(prompt_label)
            layout.addWidget(self._ai_base_prompt)
            layout.addStretch(1)
            return widget

        # ── Aba Danbooru ──────────────────────────────────────────────────

        def _build_danbooru_tab(self):
            widget = QWidget()
            layout = QVBoxLayout(widget)
            form = QFormLayout()

            blacklist_hint = QLabel("Tags excluídas de buscas (separadas por espaço):")
            blacklist_hint.setWordWrap(True)
            blacklist_hint.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px;")
            layout.addWidget(blacklist_hint)
            self._blacklist = QLineEdit()
            self._blacklist.setText(self.app_config.get("danbooru_tag_blacklist", ""))
            self._blacklist.setPlaceholderText("ex: gore violence nsfw")
            layout.addWidget(self._blacklist)

            avoid_hint = QLabel(
                "Tags que o ★ Auto evita (pesam contra, não excluem). Questionável e "
                "explícito ficam sempre de fora do Auto:"
            )
            avoid_hint.setWordWrap(True)
            avoid_hint.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px; margin-top: 6px;")
            layout.addWidget(avoid_hint)
            from src.core.custom_scorer import DEFAULT_AVOID_TAGS
            configured = self.app_config.get("danbooru_auto_avoid_tags")
            self._auto_avoid_tags = QLineEdit(DEFAULT_AVOID_TAGS if configured is None else configured)
            self._auto_avoid_tags.setPlaceholderText("vazio: não evita nenhuma tag")
            self._auto_avoid_tags.setCursorPosition(0)
            layout.addWidget(self._auto_avoid_tags)

            layout.addSpacing(8)

            self._timeout_search = self._spin_field(
                self.app_config.get("danbooru_timeout_search_s", 10), 1, 120
            )
            self._timeout_download = self._spin_field(
                self.app_config.get("danbooru_timeout_download_s", 15), 1, 300
            )
            self._page_size = self._spin_field(self.app_config.get("danbooru_page_size", 40), 10, 200)
            self._page_size.setSingleStep(10)
            self._page_size.setToolTip(
                "Mais resultados por página = menos troca de página e mais candidatos "
                "para o Auto-selecionar. Vale a partir da próxima busca."
            )
            for label, widget_ref in [
                ("Resultados por página:", self._page_size),
                ("Timeout busca (s):", self._timeout_search),
                ("Timeout download (s):", self._timeout_download),
            ]:
                form.addRow(label, widget_ref)
            layout.addLayout(form)

            layout.addSpacing(10)
            account_hint = QLabel(
                "Conta (opcional): sem login o Danbooru aceita só 2 tags por busca; Gold "
                "aceita 6 e Platinum 12. A chave de API fica em danbooru.donmai.us › "
                "My Account › API Key e é salva só no arquivo .env, nunca no config."
            )
            account_hint.setWordWrap(True)
            account_hint.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px;")
            layout.addWidget(account_hint)
            from src.core.danbooru import DANBOORU_API_KEY_KEY, DANBOORU_LOGIN_KEY
            from src.core.env_file import read_env_values
            env = read_env_values()
            account_form = QFormLayout()
            self._danbooru_login = QLineEdit(env.get(DANBOORU_LOGIN_KEY, ""))
            self._danbooru_login.setPlaceholderText("seu nome de usuário")
            self._danbooru_api_key = QLineEdit(env.get(DANBOORU_API_KEY_KEY, ""))
            self._danbooru_api_key.setEchoMode(QLineEdit.Password)
            self._danbooru_api_key.setPlaceholderText("chave de API")
            account_form.addRow("Login:", self._danbooru_login)
            account_form.addRow("Chave de API:", self._danbooru_api_key)
            layout.addLayout(account_form)
            test_row = QHBoxLayout()
            self._test_account_button = QPushButton("Testar conexão")
            self._test_account_button.setProperty("class", "secondary")
            self._test_account_button.clicked.connect(self._test_danbooru_account)
            self._account_status = QLabel("")
            self._account_status.setWordWrap(True)
            test_row.addWidget(self._test_account_button)
            test_row.addWidget(self._account_status, 1)
            layout.addLayout(test_row)
            layout.addStretch(1)
            return widget

        def _test_danbooru_account(self):
            from src.core.danbooru import DanbooruClient
            login = self._danbooru_login.text().strip()
            api_key = self._danbooru_api_key.text().strip()
            auth = (login, api_key) if login and api_key else None
            client = DanbooruClient(config=self.app_config)

            def task_fn(_cancel_event, _on_progress):
                try:
                    profile = client.fetch_profile(auth=auth)
                except Exception as exc:
                    return str(exc)
                finally:
                    client.close()
                limit = f"limite de {profile['tag_query_limit']} tags por busca."
                if auth is None:
                    return f"Sem conta: {limit}"
                return f"Conectado como {profile['name']} ({profile['level']}): {limit}"

            def on_done(text):
                self._account_status.setText(text)
                self._test_account_button.setEnabled(True)

            handle = self._task_runner.submit("qt_test_danbooru", task_fn)
            if handle is None:
                client.close()
                return
            self._test_account_button.setEnabled(False)
            self._account_status.setText("Testando a conexão...")
            handle.done.connect(on_done)

        def done(self, result):
            # fechou no meio do teste de conexão: a resposta é descartada
            self._task_runner.cancel_all()
            super().done(result)

        # ── Aba Performance ───────────────────────────────────────────────

        def _build_performance_tab(self):
            widget = QWidget()
            layout = QFormLayout(widget)

            # F12: 0 = automático (persistido como None); evita perder o modo
            # auto ao abrir e salvar o diálogo
            self._max_workers = self._spin_field(self.app_config.get("max_workers") or 0, 0, 16)
            self._max_workers.setSpecialValueText("Automático")
            self._thumb_mem_mb = self._spin_field(
                self.app_config.get("thumbnail_memory_cache_mb", 64), 8, 2048
            )
            self._thumb_disk_mb = self._spin_field(
                self.app_config.get("thumbnail_disk_cache_mb", 512), 64, 4096
            )
            self._img_cache_mb = self._spin_field(
                self.app_config.get("image_cache_max_mb", 256), 32, 2048
            )

            layout.addRow("Workers paralelos:", self._max_workers)
            layout.addRow("Cache thumb memória (MB):", self._thumb_mem_mb)
            layout.addRow("Cache thumb disco (MB):", self._thumb_disk_mb)
            layout.addRow("Cache preview (MB):", self._img_cache_mb)

            restart_note = QLabel("Alterações de performance têm efeito após reiniciar o programa.")
            restart_note.setWordWrap(True)
            restart_note.setStyleSheet(f"color: {tokens()['text_muted']}; font-size: 11px; margin-top: 8px;")
            layout.addRow(restart_note)
            return widget

        # ── Helpers ────────────────────────────────────────────────────────

        @staticmethod
        def _page(content):
            """Aba com rolagem: numa tela baixa os campos rolam em vez de se espremer."""
            area = QScrollArea()
            area.setWidgetResizable(True)
            area.setFrameShape(QScrollArea.NoFrame)
            area.setWidget(content)
            return area

        @staticmethod
        def _spin_field(value, minimum, maximum):
            field = QSpinBox()
            # o mínimo que o Qt calcula ignora a altura do tema, e os campos eram
            # espremidos uns sobre os outros na aba mais cheia
            field.setMinimumHeight(34)
            field.setRange(minimum, maximum)
            try:
                field.setValue(int(value))
            except (ValueError, TypeError):
                field.setValue(minimum)
            return field

        def _save(self):
            theme = self._theme.currentData()
            self.theme_changed = theme != self.app_config.get("ui_theme_variant", DEFAULT_THEME_VARIANT)
            self.app_config.set("ui_theme_variant", theme)
            self.app_config.set("auto_download_updates", self._auto_download_updates.isChecked())
            self.app_config.set("ai_mode", self._ai_mode.currentData())
            prompt = self._ai_base_prompt.toPlainText().strip()
            if prompt:
                self.app_config.set("ai_base_prompt", prompt)

            self.app_config.set("danbooru_tag_blacklist", self._blacklist.text().strip())
            self.app_config.set("danbooru_auto_avoid_tags", " ".join(self._auto_avoid_tags.text().split()))
            self.app_config.set("danbooru_timeout_search_s", self._timeout_search.value())
            self.app_config.set("danbooru_timeout_download_s", self._timeout_download.value())
            self.app_config.set("danbooru_page_size", self._page_size.value())
            self.app_config.set("export_size_warn_mb", float(self._size_warn_mb.value()))
            from src.core.danbooru import DANBOORU_API_KEY_KEY, DANBOORU_LOGIN_KEY
            from src.core.env_file import read_env_values, update_env_values
            from src.core.uploader import IMG_CHEST_TOKEN_KEY, normalize_token
            secrets = {
                DANBOORU_LOGIN_KEY: self._danbooru_login.text().strip(),
                DANBOORU_API_KEY_KEY: self._danbooru_api_key.text().strip(),
                IMG_CHEST_TOKEN_KEY: normalize_token(self._imgchest_token.text()) or "",
            }
            current = read_env_values()
            current[IMG_CHEST_TOKEN_KEY] = normalize_token(current.get(IMG_CHEST_TOKEN_KEY))
            changed = {k: v for k, v in secrets.items() if (current.get(k) or "") != v}
            if changed:
                try:
                    update_env_values(changed)
                    self.imgchest_token_changed = IMG_CHEST_TOKEN_KEY in changed
                except OSError as exc:
                    from src.qt.compat import QMessageBox
                    QMessageBox.warning(
                        self, "Configurações",
                        f"Não foi possível salvar a conta do Danbooru e o token do ImgChest: {exc}",
                    )

            workers = self._max_workers.value()
            self.app_config.set("max_workers", workers if workers > 0 else None)
            self.app_config.set("thumbnail_memory_cache_mb", self._thumb_mem_mb.value())
            self.app_config.set("thumbnail_disk_cache_mb", self._thumb_disk_mb.value())
            self.app_config.set("image_cache_max_mb", self._img_cache_mb.value())

            self.app_config.save()
            self.accept()

else:
    class SettingsDialog:
        def __init__(self, *_args, **_kwargs):
            raise qt_unavailable_error()
