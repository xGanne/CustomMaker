"""Borda global x individual, ajuste em lote e troca de pasta, na janela real."""
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

from src.config.settings import BORDA_HEX  # noqa: E402
from src.qt.compat import QT_AVAILABLE  # noqa: E402
from tests._qt_helpers import dispose_window, wait_for_image  # noqa: E402


@unittest.skipUnless(QT_AVAILABLE, "PySide6 not installed")
class TestBorderAndBatchFlows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from src.qt.compat import QApplication
        cls.app = QApplication.instance() or QApplication([])

    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        for target, name in (("src.core.app_config.CONFIG_FILE", "config.json"),
                             ("src.core.preset_manager.PRESETS_FILE", "presets.json")):
            patcher = patch(target, os.path.join(self.tmp, name))
            patcher.start()
            self.addCleanup(patcher.stop)
        from src.core.app_config import AppConfig
        from src.qt.main_window import QtMainWindow
        self.window = QtMainWindow(AppConfig())
        self.addCleanup(dispose_window, self.app, self.window)
        self.state = self.window.editor_state
        self.canvas = self.window.image_canvas
        self.combo = self.window.options_border_combo
        self.paths = self._images("a", 3)

    def _images(self, folder, count):
        os.makedirs(os.path.join(self.tmp, folder), exist_ok=True)
        paths = [os.path.join(self.tmp, folder, f"{folder}{i}.png") for i in range(count)]
        for i, path in enumerate(paths):
            Image.new("RGB", (300, 400 + 40 * i), (60 * i, 80, 120)).save(path)
        return paths

    def _load(self):
        self.window.add_images(self.paths, replace=True)
        self._settle()

    def _settle(self):
        problem = wait_for_image(self.app, self.window)
        self.assertFalse(problem, problem)

    # ── Troca de imagem ─────────────────────────────────────────────────

    def _count_builds(self, action):
        with patch.object(self.canvas, "set_image", wraps=self.canvas.set_image) as build:
            action()
            self._settle()
        return build.call_count

    def test_switching_to_a_cached_image_builds_it_once(self):
        self._load()
        for index in (1, 0, 2, 1):
            self.assertEqual(self._count_builds(lambda: self.window.load_image(index)), 1, index)
            self.assertEqual(self.window.current_path, self.paths[index])

    def test_neighbours_are_ready_before_the_user_gets_there(self):
        self.paths = self._images("b", 6)
        self._load()
        self.assertEqual(set(self.window._preview_cache), set(self.paths[:2]))
        self.window.load_image(3)
        self._settle()
        self.assertEqual(set(self.window._preview_cache), set(self.paths[:5]))

    def test_preloading_never_pushes_out_the_current_image(self):
        self._load()
        one = self.window._estimate_image_bytes(self.window._preview_cache[self.paths[0]])
        self.window._preview_cache_limit_bytes = int(one * 1.5)  # cabe uma prévia, não três
        self.window.load_image(2)
        self._settle()
        self.assertEqual(list(self.window._preview_cache), [self.paths[2]])

    def test_navigating_cancels_the_preloading(self):
        self._load()
        self.window._clear_preview_cache()
        self.window._prefetch_neighbors()
        handle = self.window.task_runner._tasks[self.window._active_prefetch_task_id]
        self.window.load_image(1)
        self.assertTrue(handle.cancel_event.is_set())
        self._settle()

    def test_image_removed_while_preloading_is_not_kept(self):
        self._load()
        self.window._clear_preview_cache()
        self.window._prefetch_neighbors()
        self.window.remove_images_at([1])
        self._settle()
        self.assertNotIn(self.paths[1], self.window._preview_cache)

    # ── Borda ───────────────────────────────────────────────────────────

    def test_bar_matches_the_active_border_before_any_image(self):
        self.assertEqual(self.combo.currentText(), self.state.selected_borda)
        self.combo.setCurrentText("Red")
        self.assertEqual(self.canvas._border_color, BORDA_HEX["Red"])
        self.assertIn(BORDA_HEX["Red"], self.window.options_color_swatch.styleSheet())
        self.assertEqual(self.window.options_color_edit.text(), BORDA_HEX["Red"])

    def test_color_still_changes_after_apply_to_all(self):
        self._load()
        self.combo.setCurrentText("Red")
        self.window.apply_style_to_all()
        self.combo.setCurrentText("Blue")
        self.assertEqual(self.canvas._border_color, BORDA_HEX["Blue"])
        for path in self.paths:
            exported = self.window.batch_controller.frozen()._get_task_data(path, None, source_dir=self.tmp)
            self.assertEqual(exported["border_color"], BORDA_HEX["Blue"])

    def test_combo_edits_only_the_individual_border(self):
        self._load()
        self.state.set_individual_border(self.paths[0], "Cor Personalizada", "#123456")  # como a cor Auto
        self.window._refresh_borders()
        self.assertEqual(self.combo.currentText(), "Cor Personalizada")
        self.assertEqual(self.window.options_color_edit.text(), "#123456")
        self.assertEqual(self.window.options_border_label.text(), "Só esta:")
        before = self.state.selected_borda
        self.combo.setCurrentText("Blue")
        self.assertEqual(self.canvas._border_color, BORDA_HEX["Blue"])
        self.assertEqual(self.state.selected_borda, before)
        self.assertEqual(self.state.image_dirty, {self.paths[0]})
        self.window.clear_all_individual_borders()
        self.assertEqual(self.combo.currentText(), before)
        self.assertEqual(self.window.options_border_label.text(), "Borda:")

    def test_individual_custom_color_does_not_follow_the_global_one(self):
        self._load()
        self.combo.setCurrentText("Cor Personalizada")
        self.window.options_color_edit.setText("#111111")
        self.window.toggle_individual_border(1)
        self.window.options_color_edit.setText("#222222")
        self.assertEqual(self.state.resolve_border_hex(BORDA_HEX, self.paths[1]), "#111111")
        self.assertEqual(self.state.resolve_border_hex(BORDA_HEX, self.paths[0]), "#222222")

    def test_only_images_that_changed_count_as_unexported(self):
        self._load()
        self.state.set_individual_border(self.paths[2], "Red")
        self.combo.setCurrentText("Blue")
        self.assertEqual(self.state.image_dirty, set(self.paths[:2]))
        self.state.image_dirty.clear()
        self.window.options_anim_combo.setCurrentIndex(1)
        self.assertEqual(self.state.image_dirty, set(self.paths))

    def test_preset_shows_on_an_image_with_individual_border(self):
        self._load()
        self.window.toggle_individual_border(0)
        self.window.apply_preset({"border_name": "Red"})
        self.assertEqual(self.canvas._border_color, BORDA_HEX["Red"])

    # ── Ajuste em lote ──────────────────────────────────────────────────

    def _adjust(self, *indices):
        for index in indices:
            self.state.set_image_state(self.paths[index], (5, 6), (300, 400))
        if 0 in indices:
            self.canvas.set_image_state((5, 6), (300, 400))

    def test_batch_fit_can_be_undone_per_image(self):
        self._load()
        self._adjust(0, 1)
        with patch.object(self.window, "ask_choice", return_value=0):
            self.window.apply_adjustment_to_all("auto_fit")
        self._settle()
        self.assertNotEqual(self.state.image_states[self.paths[0]]["pos"], (5, 6))
        self.window.undo_current_image()
        self.assertEqual(tuple(self.state.image_states[self.paths[0]]["pos"]), (5, 6))
        self.window.load_image(1)
        self._settle()
        self.window.undo_current_image()
        self.assertEqual(tuple(self.state.image_states[self.paths[1]]["pos"]), (5, 6))

    def test_batch_fit_can_skip_adjusted_images_or_be_cancelled(self):
        self._load()
        self._adjust(1)
        with patch.object(self.window, "ask_choice", return_value=None), \
                patch.object(self.window, "run_task") as run:
            self.window.apply_adjustment_to_all("auto_fit")
        run.assert_not_called()
        with patch.object(self.window, "ask_choice", return_value=1):
            self.window.apply_adjustment_to_all("auto_fit")
        self._settle()
        self.assertEqual(self.state.image_states[self.paths[1]]["pos"], (5, 6))
        self.assertIn(self.paths[2], self.state.user_adjusted)

    # ── Abrir pasta ─────────────────────────────────────────────────────

    def test_open_folder_asks_only_when_there_is_work_to_lose(self):
        self._load()
        other = self._images("b", 2)
        folder = os.path.dirname(other[0])
        with patch.object(self.window, "ask_choice", return_value=None) as ask:
            self.window.load_folder(os.path.dirname(self.paths[0]))
            ask.assert_not_called()
            self._settle()
            self._adjust(1)
            self.window.load_folder(folder)
            ask.assert_called_once()
        self.assertEqual(self.state.image_list, self.paths)
        with patch.object(self.window, "ask_choice", return_value=0):
            self.window.load_folder(folder)
        self.assertEqual(self.state.image_list, self.paths + other)
        self.assertEqual(self.state.image_states[self.paths[1]]["pos"], (5, 6))
        with patch.object(self.window, "ask_choice", return_value=1):
            self.window.load_folder(folder)
        self.assertEqual(self.state.image_list, other)
        self._settle()

    def test_folder_without_images_keeps_the_list(self):
        self._load()
        empty = os.path.join(self.tmp, "vazia")
        os.makedirs(empty)
        with patch.object(self.window, "show_warning") as warn:
            self.window.load_folder(empty)
        warn.assert_called_once()
        self.assertEqual(self.state.image_list, self.paths)

    def test_ask_choice_returns_the_button_or_none(self):
        from src.qt.compat import QTimer

        def answer(label):
            def click():
                box = self.app.activeModalWidget()
                next(b for b in box.buttons() if b.text() == label).click()
            QTimer.singleShot(50, click)
            return self.window.ask_choice("T", "M", ["Um", "Dois"])

        self.assertEqual(answer("Dois"), 1)
        self.assertIsNone(answer("Cancelar"))


if __name__ == "__main__":
    unittest.main()
