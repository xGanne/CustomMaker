"""M18: testes dos fluxos críticos de UI que viviam sem cobertura (F1, F2, F3, F5)."""
import importlib
import logging
import os
import shutil
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from PIL import Image, ImageDraw

from _qt_helpers import dispose_window


compat = importlib.import_module("src.qt.compat")
QT_AVAILABLE = compat.QT_AVAILABLE


def _app():
    return compat.QApplication.instance() or compat.QApplication([])


def _wait_until(app, condition, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        app.processEvents()
        if condition():
            return True
        time.sleep(0.01)
    return False


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestBeforeAfterPreservesFraming(unittest.TestCase):
    """F2: segurar B/crase mostra o original sem corromper o enquadramento."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()
        cls.canvas_module = importlib.import_module("src.qt.widgets.image_canvas")

    def test_before_after_round_trip(self):
        canvas = self.canvas_module.ImageCanvas()
        canvas.resize(800, 700)
        canvas.set_image(Image.new("RGBA", (400, 600), "white"), state={"pos": (120, 80), "size": (300, 450)})
        emitted = []
        canvas.state_changed.connect(lambda pos, size: emitted.append((pos, size)))

        canvas.show_original_preview()
        self.app.processEvents()
        # a posição temporária do "antes" nunca chega ao editor_state
        self.assertEqual(emitted, [])

        canvas.restore_edit_preview()
        self.app.processEvents()
        self.assertEqual(emitted, [])
        self.assertEqual((canvas.image_item.pos().x(), canvas.image_item.pos().y()), (120, 80))
        self.assertEqual(canvas._current_size, (300, 450))

    def test_restore_without_preview_is_harmless(self):
        canvas = self.canvas_module.ImageCanvas()
        canvas.restore_edit_preview()  # sem imagem: não pode lançar
        canvas.set_image(Image.new("RGBA", (50, 50), "white"))
        canvas.restore_edit_preview()  # sem "antes" ativo: não altera nada
        self.assertEqual(canvas._current_size, (50, 50))


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestShortcutsDoNotStealTextKeys(unittest.TestCase):
    """F3: ←/→/Ctrl+V/Ctrl+Z pertencem ao campo de texto focado."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()
        from PySide6.QtTest import QTest
        cls.QTest = QTest

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        patchers = [
            patch("src.core.app_config.CONFIG_FILE", os.path.join(self.tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(self.tmp, "presets.json")),
        ]
        for patcher in patchers:
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())
        self.window.resize(1200, 800)
        self.window.show()
        self.paths = []
        for i in range(3):
            path = os.path.join(self.tmp, f"img{i}.png")
            Image.new("RGBA", (300, 400), (60 * i, 80, 120, 255)).save(path)
            self.paths.append(path)
        self.window.add_images(self.paths, replace=True)
        _wait_until(self.app, lambda: self.window._active_image_load_task_id is None)

    def tearDown(self):
        dispose_window(self.app, self.window)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _focused_line_edit(self):
        edit = self.window.options_color_edit
        self.window.options_border_combo.setCurrentText("Cor Personalizada")  # habilita o campo
        edit.setText("#123456")
        edit.setFocus()
        edit.setCursorPosition(3)
        return edit

    def test_arrows_move_text_cursor_instead_of_navigating(self):
        edit = self._focused_line_edit()
        self.QTest.keyClick(edit, compat.Qt.Key_Right)
        self.assertEqual(edit.cursorPosition(), 4)
        self.assertEqual(self.window.current_path, self.paths[0])

    def test_ctrl_v_and_ctrl_z_go_to_the_text_field(self):
        edit = self._focused_line_edit()
        with patch.object(self.window, "paste_image") as paste, \
                patch.object(self.window, "undo_current_image") as undo:
            self.QTest.keyClick(edit, compat.Qt.Key_V, compat.Qt.ControlModifier)
            self.QTest.keyClick(edit, compat.Qt.Key_Z, compat.Qt.ControlModifier)
        paste.assert_not_called()
        undo.assert_not_called()

    def test_resize_keeps_framing_of_hidden_images(self):
        """Redimensionar recentraliza a borda: imagens fora da tela acompanham."""
        es = self.window.editor_state

        def relative(path):
            x, y = es.image_states[path]["pos"]
            return x - es.borda_pos[0], y - es.borda_pos[1]

        first = self.paths[0]
        before = relative(first)
        self.window.navigate_images(1)
        _wait_until(self.app, lambda: self.window._active_image_load_task_id is None)
        self.window.resize(900, 650)
        self.assertTrue(_wait_until(self.app, lambda: es.borda_pos == self.window.image_canvas.border_pos))
        self.app.processEvents()
        self.assertEqual(relative(first), before)
        self.assertEqual(es.borda_pos, self.window.image_canvas.border_pos)

    def test_viewing_images_does_not_mark_them_unexported(self):
        """Só ajustes de verdade disparam o aviso de "não exportado" ao sair."""
        es = self.window.editor_state
        self.window.navigate_images(1)
        _wait_until(self.app, lambda: self.window._active_image_load_task_id is None)
        self.window.resize(950, 680)
        _wait_until(self.app, lambda: es.borda_pos == self.window.image_canvas.border_pos)
        self.assertEqual(es.image_dirty, set())

        item = self.window.image_canvas.image_item
        item.setPos(item.pos().x() + 12, item.pos().y())
        self.app.processEvents()
        self.assertEqual(es.image_dirty, {self.window.current_path})

    def test_added_images_get_default_framing_in_background(self):
        """Ao adicionar imagens, o enquadramento padrão é calculado antes de abri-las."""
        es = self.window.editor_state
        self.assertTrue(_wait_until(self.app, lambda: all(p in es.image_states for p in self.paths)))
        self.assertEqual(es.auto_framed, set(self.paths))
        self.assertEqual(es.user_adjusted, set())
        self.assertEqual(es.image_dirty, set())
        # na lista, nada aparece como "ajustado" (laranja) sem ajuste do usuário
        item = self.window.image_list_panel.list_widget.item(2)
        self.assertNotIn("Enquadramento ajustado", item.toolTip())

        canvas_item = self.window.image_canvas.image_item
        canvas_item.setPos(canvas_item.pos().x() + 8, canvas_item.pos().y())
        self.app.processEvents()
        self.assertEqual(es.user_adjusted, {self.window.current_path})

    def test_undo_after_resize_restores_framing_relative_to_border(self):
        es = self.window.editor_state
        canvas = self.window.image_canvas

        def relative():
            x, y = es.image_states[self.window.current_path]["pos"]
            return x - es.borda_pos[0], y - es.borda_pos[1]

        original = relative()
        self.window.save_state_for_undo()
        canvas.image_item.setPos(canvas.image_item.pos().x() + 40, canvas.image_item.pos().y() + 25)
        self.app.processEvents()
        self.window.resize(900, 650)
        self.assertTrue(_wait_until(self.app, lambda: es.borda_pos == canvas.border_pos))
        self.window.undo_current_image()
        self.app.processEvents()
        self.assertEqual(relative(), original)

    def test_changing_default_framing_reframes_only_auto_framed_images(self):
        from src.core.image_processor import ImageProcessor
        es = self.window.editor_state
        self.assertTrue(_wait_until(self.app, lambda: all(p in es.image_states for p in self.paths)))
        # o usuário ajusta a imagem atual; as outras ficam com o automático
        current = self.window.current_path
        item = self.window.image_canvas.image_item
        item.setPos(item.pos().x() + 15, item.pos().y())
        self.app.processEvents()
        user_state = dict(es.image_states[current])
        auto_before = dict(es.image_states[self.paths[2]])

        with patch.object(ImageProcessor, "detect_anime_face", return_value=(60, 40, 90, 90)):
            self.window.set_default_framing("intelligent")
            self.assertTrue(_wait_until(self.app, lambda: es.image_states.get(self.paths[2]) not in (None, auto_before)))
        self.assertEqual(es.image_states[current], user_state)
        self.assertIn(self.paths[2], es.auto_framed)

    def test_arrows_navigate_when_canvas_has_focus(self):
        self.window.image_canvas.setFocus()
        self.QTest.keyClick(self.window.image_canvas, compat.Qt.Key_Right)
        self.assertEqual(self.window.current_path, self.paths[1])


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestExitConfirmation(unittest.TestCase):
    """M2: confirmação ao sair com "não perguntar novamente"."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(self.tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(self.tmp, "presets.json")),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())

    def tearDown(self):
        dispose_window(self.app, self.window)
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _answer(self, button, dont_ask):
        """Responde o QMessageBox assim que ele abrir."""
        def respond():
            box = self.app.activeModalWidget()
            if box is None:
                compat.QTimer.singleShot(10, respond)
                return
            box.checkBox().setChecked(dont_ask)
            box.button(button).click()
        compat.QTimer.singleShot(0, respond)

    def test_dont_ask_again_is_saved_only_when_exit_is_confirmed(self):
        QMessageBox = compat.QMessageBox
        self._answer(QMessageBox.No, dont_ask=True)
        self.assertFalse(self.window._confirm_exit_with_unexported(2))
        self.assertTrue(self.window.app_config.get("confirm_exit_with_unexported"))

        self._answer(QMessageBox.Yes, dont_ask=True)
        self.assertTrue(self.window._confirm_exit_with_unexported(2))
        self.assertFalse(self.window.app_config.get("confirm_exit_with_unexported"))

    def test_disabled_confirmation_exits_without_dialog(self):
        self.window.app_config.set("confirm_exit_with_unexported", False)
        with patch.object(compat.QMessageBox, "exec") as exec_:
            self.assertTrue(self.window._confirm_exit_with_unexported(3))
        exec_.assert_not_called()


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestFaceDetectionUnavailable(unittest.TestCase):
    """M17: sem o cascade, os botões de ajuste inteligente ficam desabilitados."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def _window(self, cascade):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(tmp, "presets.json")),
            patch("src.qt.main_window.ImageProcessor.load_face_cascade", return_value=cascade),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, window)
        return window

    def test_buttons_disabled_and_explained_without_cascade(self):
        window = self._window(None)
        for button in (window._toolbar_smart_fit_btn, window.editor_tab.smart_fit_all_btn):
            self.assertFalse(button.isEnabled())
            self.assertIn("lbpcascade_animeface.xml", button.toolTip())

    def test_buttons_enabled_with_cascade(self):
        window = self._window(object())
        self.assertTrue(window._toolbar_smart_fit_btn.isEnabled())
        self.assertTrue(window.editor_tab.smart_fit_all_btn.isEnabled())


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestMissingTokenDialog(unittest.TestCase):
    """F6: o aviso de token ausente abre o campo do token nas Configurações."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.env_file = os.path.join(self.tmp, ".env")
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(self.tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(self.tmp, "presets.json")),
            patch("src.core.uploader.ENV_FILE", self.env_file),
            patch("src.core.env_file.ENV_FILE", self.env_file),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, self.window)
        self.window.editor_state.image_list = ["qualquer.png"]
        self.window.uploader.api_token = None

    def _click(self, label):
        def respond():
            box = self.app.activeModalWidget()
            if box is None:
                compat.QTimer.singleShot(10, respond)
                return
            for button in box.buttons():
                if button.text() == label:
                    button.click()
                    return
            box.reject()
        compat.QTimer.singleShot(0, respond)

    def _fill_settings(self, token, save=True):
        """Responde às Configurações abertas pelo aviso; devolve o que estava na tela."""
        from src.qt.dialogs.settings_dialog import SettingsDialog
        seen = {}

        def respond(dialog):
            seen["tab"] = dialog.tabs.tabText(dialog.tabs.currentIndex())
            dialog._imgchest_token.setText(token)
            if save:
                dialog._save()
            return save

        patcher = patch.object(SettingsDialog, "exec", respond)
        patcher.start()
        self.addCleanup(patcher.stop)
        return seen

    def _env(self):
        from src.core.env_file import read_env_values
        return read_env_values(self.env_file)

    def test_warning_opens_the_token_field_and_goes_on_with_the_upload(self):
        seen = self._fill_settings("  token_colado ")
        self._click("Configurar")
        with patch("src.qt.compat.QInputDialog.getText", return_value=("", False)) as ask_title:
            self.window.upload_to_imgchest()
        self.assertEqual(seen["tab"], "Exportação")
        self.assertEqual(self._env()["IMG_CHEST_API_TOKEN"], "token_colado")
        self.assertEqual(self.window.uploader.api_token, "token_colado")
        ask_title.assert_called_once()

    def test_upload_stops_when_settings_are_cancelled(self):
        self._fill_settings("token_colado", save=False)
        self._click("Configurar")
        with patch("src.qt.compat.QInputDialog.getText") as ask_title:
            self.window.upload_to_imgchest()
        ask_title.assert_not_called()
        self.assertEqual(self._env(), {})

    def test_clearing_the_field_forgets_the_token(self):
        with open(self.env_file, "w", encoding="utf-8") as f:
            f.write("IMG_CHEST_API_TOKEN=antigo\nGEMINI_API_KEY=outra\n")
        self.window.uploader.reload_token()
        self._fill_settings("")
        self.window._open_settings()
        self.assertEqual(self._env(), {"GEMINI_API_KEY": "outra"})
        self.assertIsNone(self.window.uploader.api_token)

    def test_field_is_masked_and_ignores_the_placeholder(self):
        from src.qt.dialogs.settings_dialog import SettingsDialog
        with open(self.env_file, "w", encoding="utf-8") as f:
            f.write("IMG_CHEST_API_TOKEN=seu_token_aqui\n")
        dialog = SettingsDialog(self.window.app_config, self.window)
        self.assertEqual(dialog._imgchest_token.text(), "")
        self.assertEqual(dialog._imgchest_token.echoMode(), compat.QLineEdit.Password)
        dialog._imgchest_token.setText("segredo123")
        dialog._save()
        self.assertEqual(self._env()["IMG_CHEST_API_TOKEN"], "segredo123")
        self.assertNotIn("segredo123", str(self.window.app_config.config_data))

    def test_token_saved_in_env_is_used_without_restart(self):
        with open(self.env_file, "w", encoding="utf-8") as f:
            f.write("IMG_CHEST_API_TOKEN=token_novo\n")
        with patch("src.qt.compat.QInputDialog.getText", return_value=("", False)) as ask_title:
            self.window.upload_to_imgchest()
        # sem diálogo de erro: já seguiu para pedir o título do álbum
        ask_title.assert_called_once()
        self.assertEqual(self.window.uploader.api_token, "token_novo")


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestAiOffMode(unittest.TestCase):
    """O modo "off" da IA (Configurações) desativa a aba e bloqueia o envio."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(tmp, "presets.json")),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, self.window)
        self.tab = self.window.ai_tab

    def test_off_mode_disables_tab_and_blocks_sending(self):
        self.window.app_config.set("ai_mode", "off")
        self.tab.refresh_from_config()
        self.assertFalse(self.tab.apply_button.isEnabled())
        self.assertIn("desativada", self.tab.info_label.text())
        with patch.object(self.window, "run_task") as run_task,                 patch.object(self.window, "show_info") as show_info,                 patch.object(self.window, "get_active_image_copy") as get_image:
            self.tab.on_apply_click()
        run_task.assert_not_called()
        get_image.assert_not_called()
        show_info.assert_called_once()

        self.window.app_config.set("ai_mode", "safe")
        self.tab.refresh_from_config()
        self.assertTrue(self.tab.apply_button.isEnabled())

    def test_button_is_reenabled_when_task_does_not_start(self):
        with patch.object(self.window, "get_active_image_copy", return_value=Image.new("RGBA", (8, 8))),                 patch.object(self.window, "run_task", return_value=None):
            self.tab.on_apply_click()
        self.assertTrue(self.tab.apply_button.isEnabled())


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestCloseWithRunningOperation(unittest.TestCase):
    """Fechar no meio de uma exportação/upload pergunta e cancela as tasks."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(tmp, "presets.json")),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, self.window)
        self.cancelled = threading.Event()

        def long_upload(cancel_event, _progress):
            for _ in range(200):
                if cancel_event.is_set():
                    self.cancelled.set()
                    return "cancelada"
                time.sleep(0.02)
            return "completa"

        self.window.task_runner.submit("qt_upload_imgchest", long_upload)
        self.assertTrue(_wait_until(self.app, lambda: self.window.task_runner.is_running("qt_upload_imgchest")))

    def tearDown(self):
        self.window.task_runner.cancel_all()
        _wait_until(self.app, lambda: not self.window.task_runner.running_task_ids())

    def test_answering_no_keeps_window_and_operation(self):
        with patch.object(compat.QMessageBox, "question", return_value=compat.QMessageBox.No) as ask:
            self.window.close()
        ask.assert_called_once()
        self.assertTrue(self.window.isVisible() or not self.cancelled.is_set())
        self.assertFalse(self.cancelled.wait(0.2))

    def test_answering_yes_cancels_running_tasks(self):
        with patch.object(compat.QMessageBox, "question", return_value=compat.QMessageBox.Yes):
            self.window.close()
        self.assertTrue(self.cancelled.wait(2))


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestListThumbnailsOnGuiThread(unittest.TestCase):
    """F1: QPixmap/QIcon da lista só são criados na GUI thread."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def test_thumbnails_are_applied_on_main_thread(self):
        panel_module = importlib.import_module("src.qt.widgets.image_list_panel")
        tmp = tempfile.mkdtemp()
        try:
            paths = []
            for i in range(4):
                path = os.path.join(tmp, f"t{i}.png")
                Image.new("RGBA", (80, 100), "white").save(path)
                paths.append(path)
            panel = panel_module.ImageListPanel()
            threads = []
            original = panel._apply_thumbnail
            panel._thumbnail_signal.ready.disconnect()
            panel._thumbnail_signal.ready.connect(
                lambda payload: (threads.append(threading.current_thread()), original(*payload))
            )
            panel.set_paths(paths)
            self.assertTrue(_wait_until(self.app, lambda: len(threads) == len(paths)))
            self.assertTrue(all(t is threading.main_thread() for t in threads))
            panel._executor.shutdown(wait=True)
            panel.close()
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestOnlineTabLayout(unittest.TestCase):
    """Ações principais sempre à vista e lista recolhível na aba Online."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(tmp, "presets.json")),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.qt.theme import build_stylesheet
        self.addCleanup(self.app.setStyleSheet, self.app.styleSheet())
        self.app.setStyleSheet(build_stylesheet())
        self.window = self._open(1366, 728)
        self.panel = self.window.image_list_panel

    def _open(self, width, height):
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, window)
        window.resize(width, height)
        window.show()
        window.tabs.setCurrentIndex(1)
        self.app.processEvents()
        return window

    def _visible_height(self, widget):
        return widget.visibleRegion().boundingRect().height()

    def test_actions_and_a_row_of_cards_fit_on_a_small_screen(self):
        tab = self.window.online_tab
        for post_id in (1, 2):
            tab.selection_state.selected_posts_details[post_id] = {"id": post_id}
        tab._on_selection_count_changed(2)  # com o resumo da seleção aberto
        self.app.processEvents()
        for button in (tab.generate_button, tab.import_button):
            self.assertEqual(self._visible_height(button), button.height())
        self.assertGreaterEqual(self._visible_height(tab.results_grid), tab.results_grid.gridSize().height())

    def test_list_starts_collapsed_only_on_short_windows(self):
        self.assertTrue(self.panel.is_collapsed)
        self.assertFalse(self.panel.list_widget.isVisible())
        self.window.resize(1440, 920)
        self.app.processEvents()
        self.assertFalse(self.panel.is_collapsed)
        self.assertTrue(self.panel.list_widget.isVisible())

    def test_choice_is_remembered_and_valid_only_in_this_tab(self):
        self.panel.toggle_button.click()
        self.assertFalse(self.panel.is_collapsed)
        self.assertGreater(self._visible_height(self.panel.list_widget), 100)
        from src.core.app_config import AppConfig
        self.assertIs(AppConfig().get("online_list_collapsed"), False)
        self.assertFalse(self._open(1366, 728).image_list_panel.is_collapsed)
        self.panel.toggle_button.click()
        self.window.tabs.setCurrentIndex(0)
        self.app.processEvents()
        self.assertFalse(self.panel.is_collapsed)
        self.assertFalse(self.panel.toggle_button.isVisible())
        self.assertGreater(self._visible_height(self.panel.list_widget), 100)
        self.window.tabs.setCurrentIndex(1)
        self.assertTrue(self.panel.is_collapsed)

    def test_collapsing_gives_back_the_same_division(self):
        self.window.tabs.setCurrentIndex(0)
        self.app.processEvents()
        before = self.window._right_splitter.sizes()
        self.window.tabs.setCurrentIndex(1)
        self.app.processEvents()
        self.window.tabs.setCurrentIndex(0)
        self.app.processEvents()
        self.assertEqual(self.window._right_splitter.sizes(), before)


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestFinishingTouches(unittest.TestCase):
    """Configurações, barra lateral e lembrar a janela."""

    @classmethod
    def setUpClass(cls):
        cls.app = _app()

    def setUp(self):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp, True)
        for patcher in (
            patch("src.core.app_config.CONFIG_FILE", os.path.join(tmp, "config.json")),
            patch("src.core.preset_manager.PRESETS_FILE", os.path.join(tmp, "presets.json")),
            patch("src.core.env_file.ENV_FILE", os.path.join(tmp, ".env")),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.qt.theme import build_stylesheet
        self.addCleanup(self.app.setStyleSheet, self.app.styleSheet())
        self.app.setStyleSheet(build_stylesheet())

    def _open(self):
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, window)
        # a tela dos testes tem 800 px: sem isto a janela não caberia nela
        window.setMinimumSize(300, 300)
        return window

    def _show(self, window):
        window.show()
        for _ in range(3):
            self.app.processEvents()

    # ── Configurações ───────────────────────────────────────────────────

    def _settings(self, **values):
        from src.core.app_config import AppConfig
        from src.qt.dialogs.settings_dialog import SettingsDialog
        config = AppConfig()
        for key, value in values.items():
            config.set(key, value)
        dialog = SettingsDialog(config)
        self.addCleanup(dialog.deleteLater)
        return dialog, config

    def test_number_fields_do_not_overlap(self):
        dialog, _config = self._settings()
        dialog.show()
        for index in range(dialog.tabs.count()):
            dialog.tabs.setCurrentIndex(index)
            self.app.processEvents()
            fields = [f for f in dialog.tabs.currentWidget().findChildren(compat.QSpinBox) if f.isVisible()]
            tops = sorted((f.mapTo(dialog, f.rect().topLeft()).y(), f.height()) for f in fields)
            for (top, height), (below, _h) in zip(tops, tops[1:]):
                self.assertLessEqual(top + height, below)
            for _top, height in tops:
                self.assertGreaterEqual(height, 34)

    def test_ai_modes_have_names_and_keep_the_saved_values(self):
        for mode in ("safe", "off", "provider_default"):
            dialog, config = self._settings(ai_mode=mode)
            self.assertNotIn(dialog._ai_mode.currentText(), ("safe", "off", "provider_default"))
            dialog._save()
            self.assertEqual(config.get("ai_mode"), mode)

    def test_cancel_is_secondary(self):
        dialog, _config = self._settings()
        buttons = {b.text().replace("&", ""): b.property("class") for b in
                   dialog.findChild(compat.QDialogButtonBox).buttons()}
        self.assertEqual(sorted(buttons.values(), key=str), [None, "secondary"])

    # ── Barra lateral ───────────────────────────────────────────────────

    def test_sidebar_buttons_are_labelled_and_fit(self):
        window = self._open()
        window.resize(1366, 728)
        self._show(window)
        buttons = [b for b in window.findChild(compat.QToolBar).findChildren(compat.QToolButton)
                   if b.objectName() != "qt_toolbar_ext_button"]
        self.assertEqual(len(buttons), 10)
        for button in buttons:
            self.assertTrue(button.text())
            self.assertTrue(button.isVisible(), button.text())
            width = button.fontMetrics().horizontalAdvance(button.text())
            self.assertLessEqual(width, button.width() - 4, button.text())

    # ── Lembrar a janela ────────────────────────────────────────────────

    def test_size_position_and_dividers_come_back(self):
        window = self._open()
        self._show(window)
        window.setGeometry(40, 30, 700, 620)
        self.app.processEvents()
        window._main_splitter.setSizes([250, 420])
        window._right_splitter.setSizes([300, 220])
        self.app.processEvents()
        saved = (window.geometry(), window._main_splitter.sizes(), window._right_splitter.sizes())
        window.close()
        again = self._open()
        self._show(again)
        self.assertEqual((again.geometry(), again._main_splitter.sizes(), again._right_splitter.sizes()), saved)

    def test_maximized_comes_back_maximized(self):
        window = self._open()
        window.showMaximized()
        self.app.processEvents()
        window.close()
        again = self._open()
        self._show(again)
        self.assertTrue(again.isMaximized())

    def test_missing_monitor_opens_on_the_main_one(self):
        window = self._open()
        self._show(window)
        window.setGeometry(9000, 5000, 700, 620)
        self.app.processEvents()
        window.close()
        again = self._open()
        self._show(again)
        screen = self.app.primaryScreen().availableGeometry()
        self.assertTrue(screen.contains(again.geometry().center()), again.geometry())

    def test_collapsed_list_does_not_become_the_saved_division(self):
        window = self._open()
        self._show(window)
        window.setGeometry(40, 30, 700, 620)
        self.app.processEvents()
        before = window._right_splitter.sizes()
        window.app_config.set("online_list_collapsed", True)
        window.tabs.setCurrentIndex(1)
        self.app.processEvents()
        window.close()
        again = self._open()
        self._show(again)
        self.assertEqual(again._right_splitter.sizes(), before)


class TestBatchResultOrder(unittest.TestCase):
    """F5: resultados do lote saem na ordem da lista, não na de conclusão."""

    def test_results_follow_task_order_even_when_first_task_finishes_last(self):
        from src.controllers.batch_controller import BatchController
        from src.core.editor_state import EditorState

        tmp = tempfile.mkdtemp()
        controller = None
        try:
            paths = []
            # a primeira imagem é bem maior, então tende a terminar por último
            for i, size in enumerate([(3000, 4000), (200, 300), (200, 300), (200, 300)]):
                path = os.path.join(tmp, f"o{i}.png")
                image = Image.new("RGBA", size, (40 * i, 90, 160, 255))
                ImageDraw.Draw(image).line((0, 0) + size, fill="white", width=5)
                image.save(path)
                paths.append(path)
            state = EditorState(image_list=paths)

            class Cfg:
                def get(self, key, default=None):
                    return 4 if key == "max_workers" else default

            controller = BatchController(editor_state=state, app_config=Cfg(), borda_hex={"White": "#FFFFFF"})
            out_dir = os.path.join(tmp, "out")
            os.makedirs(out_dir)
            tasks = [
                controller._get_task_data(p, os.path.join(out_dir, os.path.basename(p)), source_dir=tmp)
                for p in paths
            ]
            batch = controller._run_batch(tasks)
            self.assertEqual([r.get("path") for r in batch["results"]], paths)
            self.assertTrue(all(r.get("status") == "success" for r in batch["results"]))
        finally:
            if controller is not None:
                controller.shutdown()
            shutil.rmtree(tmp, ignore_errors=True)


class TestFaceDetectionConcurrency(unittest.TestCase):
    """A detecção de rosto pode ser chamada de várias threads ao mesmo tempo."""

    def test_concurrent_detection_does_not_fail(self):
        from src.core.image_processor import ImageProcessor

        cascade = ImageProcessor.load_face_cascade()
        if cascade is None:
            self.skipTest("lbpcascade_animeface.xml indisponível")
        image = Image.new("RGBA", (1000, 750), (200, 80, 80, 255))
        logger = logging.getLogger("src.core.image_processor")
        with self.assertNoLogs(logger, level="WARNING"):
            with ThreadPoolExecutor(max_workers=4) as executor:
                results = list(executor.map(
                    lambda _i: ImageProcessor.detect_all_anime_faces(image, cascade), range(8)
                ))
        self.assertEqual(results, [[]] * 8)


if __name__ == "__main__":
    unittest.main()
