"""Tests for AdjustmentsMixin."""
import unittest
from collections import OrderedDict
from unittest.mock import MagicMock, patch

from PIL import Image


def _make_image(w=225, h=350):
    return Image.new("RGBA", (w, h), "white")


class _FakeAdjuster:
    """Minimal stub that includes only AdjustmentsMixin."""
    from src.qt.mixins.adjustments_mixin import AdjustmentsMixin

    class _Impl(AdjustmentsMixin):
        def __init__(self):
            from src.core.editor_state import EditorState
            from collections import OrderedDict
            self.editor_state = EditorState()
            self.editor_state.borda_pos = (0, 0)
            self.ui_preferences = MagicMock()
            self.edited_images = {}
            self._preview_cache = OrderedDict()
            self._preview_cache_current_bytes = 0
            self._preview_cache_limit_bytes = 256 * 1024 * 1024
            self.current_path = None
            self.face_cascade = None
            self.image_canvas = MagicMock()
            self.task_runner = MagicMock()
            self._warnings = []
            self._infos = []
            self._statuses = []
            self._undo_labels = []

        def show_warning(self, _t, msg):
            self._warnings.append(msg)

        def show_info(self, _t, msg):
            self._infos.append(msg)

        def show_status(self, msg, **_kw):
            self._statuses.append(msg)

        def get_active_image_copy(self):
            return None

        def get_framing_image(self):
            return self.get_active_image_copy()

        def save_state_for_undo(self, label=""):
            self._undo_labels.append(label)

        def _rename_last_undo_step(self, label):
            self._undo_labels[-1] = label

        def run_task(self, *_a, **_kw):
            pass

        def _dispose_images(self, images):
            for img in images:
                if img:
                    try:
                        img.close()
                    except Exception:
                        pass

        def _get_preview_cache_copy(self, path):
            cached = self._preview_cache.get(path)
            if cached is None:
                return None
            return cached.copy()

        def refresh_current_canvas(self):
            pass

        def refresh_options_bar(self):
            pass

        def refresh_list_indicators(self):
            pass

        def apply_auto_fit(self, push_undo=True):
            pass

    def __new__(cls):
        return cls._Impl()


class TestAdjustmentsMixin(unittest.TestCase):

    def test_copy_framing_no_current_path(self):
        adj = _FakeAdjuster()
        adj.current_path = None
        adj.copy_framing_to_all()
        self.assertTrue(any("selecionada" in w for w in adj._warnings))

    def test_copy_framing_no_state(self):
        adj = _FakeAdjuster()
        adj.current_path = "/a.png"
        adj.editor_state.image_list = ["/a.png", "/b.png"]
        adj.copy_framing_to_all()
        self.assertTrue(any("enquadramento" in w.lower() for w in adj._warnings))

    def test_copy_framing_propagates_to_all(self):
        adj = _FakeAdjuster()
        adj.current_path = "/a.png"
        adj.editor_state.image_list = ["/a.png", "/b.png", "/c.png"]
        adj.editor_state.set_image_state("/a.png", (10, 20), (100, 150))
        adj.copy_framing_to_all()
        self.assertEqual(adj.editor_state.image_states["/b.png"]["pos"], (10, 20))
        self.assertEqual(adj.editor_state.image_states["/c.png"]["size"], (100, 150))
        # current image should NOT be overwritten by itself
        self.assertEqual(adj.editor_state.image_states["/a.png"]["pos"], (10, 20))

    def test_apply_style_to_all_warns_empty_list(self):
        adj = _FakeAdjuster()
        adj.apply_style_to_all()
        self.assertTrue(any("nenhuma" in w.lower() for w in adj._warnings))

    def test_apply_style_makes_the_shown_border_global(self):
        adj = _FakeAdjuster()
        state = adj.editor_state
        state.image_list = ["/a.png", "/b.png", "/c.png"]
        state.selected_borda = "Red"
        state.set_individual_border("/a.png", "Cor Personalizada", "#123456")
        state.set_individual_border("/b.png", "Blue")
        adj.current_path = "/a.png"
        adj.apply_style_to_all()
        self.assertEqual((state.selected_borda, state.custom_borda_hex), ("Cor Personalizada", "#123456"))
        self.assertEqual(state.individual_bordas, {})
        self.assertEqual(state.image_dirty, {"/b.png", "/c.png"})  # a.png já era assim


class _FakeConfig:
    def __init__(self):
        self.data = {}
        self.saves = 0

    def get(self, key, default=None):
        return self.data.get(key, default)

    def set(self, key, value):
        self.data[key] = value

    def save(self):
        self.saves += 1


class TestApplyPresetOptionalParts(unittest.TestCase):
    """M11: presets podem trazer enquadramento padrão e blacklist."""

    def _adjuster(self):
        adj = _FakeAdjuster()
        adj.app_config = _FakeConfig()
        adj.editor_tab = MagicMock()
        adj.online_tab = MagicMock()
        return adj

    def test_preset_without_optional_parts_keeps_them(self):
        adj = self._adjuster()
        adj.app_config.data["danbooru_tag_blacklist"] = "gore"
        adj.apply_preset({"border_name": "Red", "animation_type": "Nenhuma"})
        self.assertEqual(adj.editor_state.default_framing, "auto_fit")
        self.assertEqual(adj.app_config.get("danbooru_tag_blacklist"), "gore")
        adj.online_tab.refresh_from_config.assert_not_called()

    def test_preset_applies_framing_and_blacklist(self):
        adj = self._adjuster()
        adj.apply_preset({
            "border_name": "Red",
            "default_framing": "intelligent",
            "danbooru_blacklist": " gore  violence ",
        })
        self.assertEqual(adj.editor_state.default_framing, "intelligent")
        self.assertEqual(adj.app_config.get("default_framing"), "intelligent")
        self.assertEqual(adj.app_config.get("danbooru_tag_blacklist"), "gore  violence")
        adj.online_tab.refresh_from_config.assert_called_once()

    def test_invalid_framing_is_ignored(self):
        adj = self._adjuster()
        adj.apply_preset({"default_framing": "qualquer"})
        self.assertEqual(adj.editor_state.default_framing, "auto_fit")


class TestIntelligentFitCyclesFaces(unittest.TestCase):
    """Repetir o Ajuste Inteligente alterna entre os rostos da imagem."""

    def _adjuster(self):
        from src.qt.mixins.adjustments_mixin import AdjustmentsMixin
        adj = _FakeAdjuster()
        adj.current_path = "/grupo.png"
        adj.editor_state.image_list = ["/grupo.png"]
        adj.face_cascade = object()
        image = _make_image(800, 600)
        adj.get_active_image_copy = lambda: image.copy()
        return adj

    def test_each_press_frames_the_next_face_and_wraps_around(self):
        from src.core.image_processor import ImageProcessor
        adj = self._adjuster()
        faces = [(300, 100, 150, 150), (50, 80, 100, 100), (600, 300, 60, 60)]
        expected = [ImageProcessor.calculate_intelligent_frame_pos(_make_image(800, 600), f, (0, 0)) for f in faces]
        seen = []
        with patch.object(ImageProcessor, "detect_faces_ranked", return_value=faces):
            for _ in range(4):
                adj.apply_intelligent_fit()
                state = adj.editor_state.image_states["/grupo.png"]
                seen.append((state["size"][0], state["size"][1], state["pos"][0], state["pos"][1]))
        self.assertEqual(seen, [tuple(expected[0]), tuple(expected[1]), tuple(expected[2]), tuple(expected[0])])
        self.assertIn("Rosto 1 de 3", adj._statuses[-1])

    def test_single_face_keeps_simple_message(self):
        from src.core.image_processor import ImageProcessor
        adj = self._adjuster()
        with patch.object(ImageProcessor, "detect_faces_ranked", return_value=[(300, 100, 150, 150)]):
            adj.apply_intelligent_fit()
            adj.apply_intelligent_fit()
        self.assertEqual(adj._statuses[-1], "Ajuste inteligente aplicado.")

    def test_no_face_is_told_without_a_dialog(self):
        from src.core.image_processor import ImageProcessor
        from src.qt.mixins.adjustments_mixin import AdjustmentsMixin
        adj = self._adjuster()
        adj.apply_auto_fit = lambda push_undo=True: AdjustmentsMixin.apply_auto_fit(adj, push_undo)
        with patch.object(ImageProcessor, "detect_faces_ranked", return_value=[]):
            adj.apply_intelligent_fit()
        self.assertEqual(adj._warnings, [])
        self.assertIn("Nenhum rosto detectado", adj._statuses[-1])  # não some atrás de "Auto fit aplicado"
        self.assertIn("/grupo.png", adj.editor_state.image_states)

    def test_undo_steps_are_named_after_the_action(self):
        from src.core.image_processor import ImageProcessor
        from src.qt.mixins.adjustments_mixin import AdjustmentsMixin
        adj = self._adjuster()
        faces = [(300, 100, 150, 150), (50, 80, 100, 100)]
        with patch.object(ImageProcessor, "detect_faces_ranked", return_value=faces):
            adj.apply_intelligent_fit()
            adj.apply_intelligent_fit()
        AdjustmentsMixin.apply_auto_fit(adj)  # o fake substitui apply_auto_fit
        self.assertEqual(
            adj._undo_labels,
            ["Ajuste inteligente — rosto 1 de 2", "Ajuste inteligente — rosto 2 de 2", "Auto fit"],
        )
