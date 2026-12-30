"""Configuração comum dos testes."""
import gc
import os
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor

import pytest

# Qt sem tela também na máquina local (o CI já usa): as janelas dos testes não
# aparecem nem roubam o foco de outros programas (jogo em tela cheia, navegador).
# Precisa vir antes de qualquer QApplication ser criado.
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")


@pytest.fixture(autouse=True)
def _export_pool_in_threads(request):
    """Exportação em threads, no próprio processo do pytest.

    O app usa um pool de processos (até 4); cada processo carrega numpy,
    OpenCV e PIL de novo, e a suíte passava de 680 MB de RAM com 7 processos
    Python. Para testar o que o lote produz, threads bastam. Testes do próprio
    pool (spawn, freeze_support do exe) usam `@pytest.mark.real_pool`.
    """
    if request.node.get_closest_marker("real_pool"):
        yield
        return
    from src.controllers.batch_controller import BatchController
    original = BatchController.executor_factory
    BatchController.executor_factory = ThreadPoolExecutor
    try:
        yield
    finally:
        BatchController.executor_factory = original


_modules_at_freeze = 0


def _collect_previous_test():
    """Recolhe as janelas do teste anterior, que só agora ninguém mais segura.

    Uma coleta percorre todos os objetos vivos, e quase todos são de bibliotecas
    (Qt, OpenCV, IA): era boa parte do tempo da suíte. Congelados, eles ficam de
    fora. Congelar só quando entram muitos módulos novos, e nunca a cada teste:
    objetos de teste ainda vivos ficariam presos, com as imagens deles.
    """
    global _modules_at_freeze
    if len(sys.modules) - _modules_at_freeze < 50:
        gc.collect()
        return
    _modules_at_freeze = len(sys.modules)
    gc.unfreeze()
    gc.collect()
    gc.freeze()


@pytest.fixture(autouse=True)
def _flush_deferred_qt_deletes(request):
    """Destrói ao fim de cada teste os objetos Qt marcados com deleteLater().

    Sem um loop de eventos rodando (como nos testes), os deleteLater() de
    janelas, abas e diálogos ficavam acumulados e o Qt os destruía de uma vez,
    mais tarde, no meio de outro teste — com threads e timers de testes
    antigos ainda ligados a eles (crash intermitente em test_session). Aqui a
    destruição acontece num ponto controlado, no teste que criou os objetos.
    """
    _collect_previous_test()
    yield
    if isinstance(request.instance, unittest.TestCase):
        # setUp, tearDown e cleanups já rodaram: sem isto o objeto do teste segura
        # self.window e as imagens dela durante os testes seguintes
        vars(request.instance).clear()
    try:
        from src.qt.compat import QT_AVAILABLE
        if not QT_AVAILABLE:
            return
        from PySide6.QtCore import QCoreApplication, QEvent
        if QCoreApplication.instance() is None:
            return
        # ciclos de referência com objetos Qt deixados pelo teste são liberados
        # aqui, na GUI thread — e não pelo coletor rodando por acaso numa thread
        # de trabalho do teste seguinte (destruir QObject fora da thread dele
        # corrompe o heap)
        gc.collect()
        QCoreApplication.sendPostedEvents(None, QEvent.DeferredDelete)
        QCoreApplication.processEvents()
    except ImportError:
        pass
