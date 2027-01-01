import importlib
import os
import shutil
import tempfile
import unittest
from unittest.mock import patch

from src.qt.mixins.export_mixin import DISCORD_MESSAGE_LIMIT, ExportMixin


def _links(count):
    return [f"https://cdn.imgchest.com/files/{i:011d}.png" for i in range(count)]


class TestMudaeCommands(unittest.TestCase):
    """O comando do Mudae é dividido para caber no limite do Discord."""

    def test_small_album_is_a_single_command(self):
        links = _links(5)
        self.assertEqual(ExportMixin.mudae_commands("Miku", links), [ExportMixin.mudae_command("Miku", links)])

    def test_large_album_is_split_under_the_limit_keeping_order(self):
        links = _links(120)
        parts = ExportMixin.mudae_commands("Hatsune Miku", links)
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(len(part) <= DISCORD_MESSAGE_LIMIT for part in parts))
        self.assertTrue(all(part.startswith("$ai Hatsune Miku $\n") for part in parts))
        # todas as imagens, na ordem original, sem repetir
        recovered = [link for part in parts for link in part.split("\n")[1:]]
        recovered = [link.rstrip(" $") for link in recovered]
        self.assertEqual(recovered, links)

    def test_parts_are_filled_as_much_as_possible(self):
        parts = ExportMixin.mudae_commands("Miku", _links(200))
        # todas as partes menos a última ficam perto do limite (não sobra espaço para mais um link)
        link_cost = len(" $\n") + len(_links(1)[0])
        for part in parts[:-1]:
            self.assertGreater(len(part) + link_cost, DISCORD_MESSAGE_LIMIT)

    def test_no_links_means_no_command(self):
        self.assertEqual(ExportMixin.mudae_commands("Miku", []), [])


class TestSuggestTitle(unittest.TestCase):
    """Mesma regra do app do celular (web/src/core/mudae.ts)."""

    def test_first_tag_becomes_a_name(self):
        from src.core.mudae import suggest_title
        for query, expected in {
            "hatsune_miku": "Hatsune Miku",
            "nihilux_(honkai:_star_rail)": "Nihilux",
            "rem_(re:zero) solo 1girl": "Rem",
            "  ": "",
            "": "",
            "élise_01": "Élise 01",
        }.items():
            self.assertEqual(suggest_title(query), expected, query)


compat = importlib.import_module("src.qt.compat")


@unittest.skipUnless(compat.QT_AVAILABLE, "PySide6 not installed")
class TestUploadResult(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = compat.QApplication.instance() or compat.QApplication([])

    def setUp(self):
        from _qt_helpers import dispose_window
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

    def test_one_copy_button_per_part(self):
        links = _links(100)
        expected = ExportMixin.mudae_commands("Miku", links)
        dialog = self.window.show_upload_result("Miku", links, "100 enviadas")
        self.addCleanup(dialog.close)
        self.assertEqual(len(dialog.copy_buttons), len(expected))
        dialog.copy_buttons[-1].click()
        self.assertEqual(compat.QGuiApplication.clipboard().text(), expected[-1])
        self.assertIn(f"{len(expected)}/{len(expected)}", dialog.copy_buttons[-1].text())
        self.assertIn(f"Parte {len(expected)} de {len(expected)} copiada", dialog.copied_label.text())

    def test_single_part_keeps_simple_button(self):
        dialog = self.window.show_upload_result("Miku", _links(3), "3 enviadas")
        self.addCleanup(dialog.close)
        self.assertEqual([b.text() for b in dialog.copy_buttons], ["Copiar comando"])

    def test_first_part_is_already_copied(self):
        links = _links(100)
        dialog = self.window.show_upload_result("Miku", links, "100 enviadas")
        self.addCleanup(dialog.close)
        expected = ExportMixin.mudae_commands("Miku", links)
        self.assertEqual(compat.QGuiApplication.clipboard().text(), expected[0])
        self.assertIn(f"Parte 1 de {len(expected)} copiada", dialog.copied_label.text())

    def test_every_error_is_listed_in_the_same_window(self):
        errors = [f"falha {i}" for i in range(60)]
        dialog = self.window.show_upload_result("Miku", _links(1), "1 de 61 enviada", errors=errors)
        self.addCleanup(dialog.close)
        self.assertEqual(dialog.errors_text.toPlainText().splitlines(), errors)

    def test_without_links_the_clipboard_is_untouched(self):
        compat.QGuiApplication.clipboard().setText("meu texto")
        dialog = self.window.show_upload_result("Miku", [], "Nenhuma custom enviada.", errors=["sem internet"])
        self.addCleanup(dialog.close)
        self.assertEqual(compat.QGuiApplication.clipboard().text(), "meu texto")
        self.assertEqual(dialog.copy_buttons, [])

    def test_title_comes_from_the_last_search_then_the_folder(self):
        window = self.window
        self.assertEqual(window.suggested_album_title(), "CustomMaker")
        window.editor_state.image_list = [os.path.join("fotos", "Rem e Ram", "a.png")]
        self.assertEqual(window.suggested_album_title(), "Rem e Ram")
        window.editor_state.image_list = [os.path.join("fotos", "hatsune_miku", "a.png")]
        self.assertEqual(window.suggested_album_title(), "Hatsune Miku")
        window.editor_state.image_list = [os.path.join("tmp", "CustomMakerPaste", "a.png")]
        self.assertEqual(window.suggested_album_title(), "CustomMaker")
        window.online_tab._active_query_label = "nihilux_(honkai:_star_rail)"
        self.assertEqual(window.suggested_album_title(), "Nihilux")


if __name__ == "__main__":
    unittest.main()
