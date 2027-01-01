"""Abre a janela Qt sem aparecer na tela, segue os passos e salva os prints.

Chamado pelo print.py. Dados do app em pasta temporária, rede bloqueada e
Danbooru simulado: nada lê nem altera a configuração, a sessão ou o .env reais.
"""
import ctypes
import json
import os
import re
import sys
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CONFIG = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
sys.path.insert(0, CONFIG["base"])
os.environ["QT_QPA_PLATFORM"] = "offscreen"
os.environ.setdefault("QT_QPA_FONTDIR", "C:/Windows/Fonts")

import src.utils.resource_loader as recursos  # noqa: E402

DADOS = Path(CONFIG["temp"]) / f"dados_{Path(CONFIG['saida']).name}"
DADOS.mkdir()
recursos.app_data_dir = lambda: str(DADOS)

import requests  # noqa: E402


def _sem_rede(*_args, **_kwargs):
    raise requests.ConnectionError("rede bloqueada durante o print")


requests.Session.request = _sem_rede

from PySide6.QtCore import Qt, QTimer  # noqa: E402
from PySide6.QtGui import QFont, QKeySequence  # noqa: E402
from PySide6.QtTest import QTest  # noqa: E402
from PySide6.QtWidgets import (  # noqa: E402
    QAbstractButton, QApplication, QComboBox, QLineEdit, QScrollArea, QTabWidget,
)

from shiboken6 import isValid  # noqa: E402

from src.controllers.batch_controller import BatchController  # noqa: E402
from src.core.app_config import AppConfig  # noqa: E402
from src.qt.app import install_qt_translations  # noqa: E402
from src.qt.main_window import QtMainWindow  # noqa: E402
from src.qt.theme import build_stylesheet, set_active_theme  # noqa: E402

BatchController.executor_factory = ThreadPoolExecutor  # sem processos extras
AMOSTRAS = sorted(p for p in Path(CONFIG["amostras"]).iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp"))


def sair(codigo):
    """Encerra na hora: as threads de miniatura não precisam terminar."""
    sys.stdout.flush()
    sys.stderr.flush()
    kernel = ctypes.windll.kernel32
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    kernel.TerminateProcess.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    kernel.TerminateProcess(kernel.GetCurrentProcess(), codigo)


def combina(procurado, texto):
    if len(procurado) > 2 and procurado[0] == procurado[-1] == "/":
        return re.search(procurado[1:-1], texto or "") is not None
    return procurado == (texto or "")


def posts(_tags, limit=40, page=1):
    return [{
        "id": page * 1000 + i, "rating": "gggs"[i % 4], "score": i * 13, "image_width": 850, "image_height": 1200,
        "file_ext": "jpg", "tag_string": "1girl solo hatsune_miku long_hair twintails smile",
        "tag_string_character": "hatsune_miku",
        "preview_file_url": str(AMOSTRAS[i % len(AMOSTRAS)]), "file_url": str(AMOSTRAS[i % len(AMOSTRAS)]),
    } for i in range(limit)]


class Roteiro:
    def __init__(self, app, janela):
        self.app, self.janela = app, janela

    def topo(self):
        """O diálogo aberto por último, ou a janela principal."""
        abertos = [w for w in self.app.topLevelWidgets() if w.isVisible() and w.isWindow() and w is not self.janela]
        return self.app.activeModalWidget() or (abertos[-1] if abertos else self.janela)

    def achar(self, tipo, testa, descricao, indice=0):
        # isValid: o PySide às vezes ainda lista um botão de um diálogo que já fechou
        achados = [w for w in self.topo().findChildren(tipo) if isValid(w) and w.isVisible() and testa(w)]
        if len(achados) <= indice:
            raise LookupError(f"não achei {descricao} em '{self.topo().windowTitle()}'")
        return achados[indice]

    def executar(self, acao, valor):
        w = self.janela
        if acao == "imagens":
            w.add_images([str(p) for p in AMOSTRAS[:valor]])
        elif acao == "selecionar_imagem":
            w.load_image(valor)
        elif acao == "aba":
            abas = self.topo().findChild(QTabWidget)
            indice = next((i for i in range(abas.count()) if combina(valor, abas.tabText(i))), None)
            if indice is None:
                raise LookupError(f"não achei a aba {valor}")
            abas.setCurrentIndex(indice)
        elif acao == "buscar":
            w.online_tab.search_edit.setText(valor)
            w.online_tab.search()
        elif acao == "marcar_resultados":
            for i in range(valor):
                w.online_tab.results_grid.item(i).setSelected(True)
        elif acao == "comando":
            comando = next((c for c in w.commands.all() if valor in (c.id, c.title)), None)
            if comando is None:
                raise LookupError(f"não achei o comando {valor} (Ctrl+K)")
            comando.handler()
        elif acao == "clicar":
            self.achar(QAbstractButton, lambda b: combina(valor, b.text().replace("&", "")) or combina(valor, b.toolTip()),
                       f"o botão {valor}").click()
        elif acao == "escolher":
            combo = self.achar(QComboBox, lambda c: c.findText(valor) >= 0, f"um seletor com a opção {valor}")
            combo.setCurrentText(valor)
        elif acao == "preencher":
            self.achar(QLineEdit, lambda e: combina(valor["campo"], e.placeholderText()),
                       f"o campo {valor['campo']}").setText(valor["valor"])
        elif acao == "imgchest":
            def enviar(arquivos, *_args, **_kwargs):
                ok = arquivos[:max(0, len(arquivos) - valor)]
                return ([f"https://cdn.imgchest.com/files/exemplo{i:04d}.png" for i in range(len(ok))],
                        [f"{a['filename']}: sem conexão com o ImgChest" for a in arquivos[len(ok):]])
            w.uploader.api_token, w.uploader.upload_images = "exemplo", enviar
        elif acao == "tamanho":
            w.resize(*valor)
        elif acao == "rolar":
            for area in self.topo().findChildren(QScrollArea):
                if area.isVisible():
                    barra = area.verticalScrollBar()
                    barra.setValue(barra.maximum() if valor == "fim" else 0)
        elif acao == "tecla":
            combinacao = QKeySequence(valor)[0]
            foco = self.app.focusWidget() or self.topo()
            QTest.keyClick(foco, Qt.Key(combinacao.key()), combinacao.keyboardModifiers())
        elif acao != "esperar":
            raise LookupError(f"passo desconhecido: {acao}")

    def calma(self, limite=8.0):
        """Espera as tarefas terminarem e duas capturas iguais (animação: no máximo 2 s)."""
        inicio, anterior = time.monotonic(), None
        while time.monotonic() - inicio < limite:
            yield 200
            if self.janela.task_runner.running_task_ids():
                continue
            atual = self.topo().grab().toImage()
            if anterior is not None and atual == anterior:
                return
            if time.monotonic() - inicio > 2 and self.janela.editor_state.has_animation:
                return
            anterior = atual

    def passos(self):
        for item in CONFIG["prints"]:
            for passo in item.get("passos", []):
                (acao, valor), = passo.items()
                # em um timer à parte: um diálogo modal prende a chamada, e o roteiro segue
                QTimer.singleShot(0, lambda a=acao, v=valor: protegido(lambda: self.executar(a, v)))
                yield valor if acao == "esperar" else 150
                yield from self.calma()
            yield from self.calma()
            alvo = self.janela if item.get("alvo") == "janela" else self.topo()
            alvo.grab().save(str(Path(CONFIG["saida"]) / f"{item['nome']}.png"))


def protegido(funcao):
    try:
        return funcao()
    except LookupError as erro:
        print(f"ERRO: {erro}", file=sys.stderr)
    except Exception:
        traceback.print_exc()
    sair(1)


def main():
    app = QApplication([])
    install_qt_translations(app)
    app.setFont(QFont("Segoe UI", 10))
    config = AppConfig()
    config.set("command_palette_hint_shown", True)
    if CONFIG.get("tema"):
        config.set("ui_theme_variant", CONFIG["tema"])
    set_active_theme(config.get("ui_theme_variant"))
    app.setStyleSheet(build_stylesheet())
    janela = QtMainWindow(config)
    janela.uploader.api_token = None  # o .env do projeto é carregado ao importar o app
    cliente = janela.online_tab.client
    cliente.search_posts = posts
    cliente.download_image = lambda url, *_a, **_k: Path(url).read_bytes()
    janela.resize(*CONFIG.get("tamanho", [1440, 920]))
    janela.show()
    passos = Roteiro(app, janela).passos()

    def seguir():
        espera = protegido(lambda: next(passos, None))
        if espera is None:
            sair(0)
        QTimer.singleShot(espera, seguir)

    QTimer.singleShot(300, seguir)
    app.exec()


protegido(main)
