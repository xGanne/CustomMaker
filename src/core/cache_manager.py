import hashlib
import logging
import os
import threading
import time

from src.utils.resource_loader import app_data_path


logger = logging.getLogger(__name__)


class _FolderTotal:
    """Bytes ocupados por uma pasta de cache (None = ainda não medida)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.bytes = None


# a busca e a galeria expandida abrem a mesma pasta: o total é um só
_folder_totals = {}
_folder_totals_lock = threading.Lock()


class CacheManager:
    # a limpeza desce até aqui, para não repetir a cada gravação com o cache cheio
    _SWEEP_TARGET = 0.9

    def __init__(self, cache_dir=None, max_age_days=3, max_disk_size_mb=512):
        # F19: cache ancorado no diretório de dados do app, não no cwd
        self.cache_dir = cache_dir or app_data_path(".cache")
        self.max_age_days = max_age_days
        self.max_disk_size_bytes = max(0, int(float(max_disk_size_mb) * 1024 * 1024))
        with _folder_totals_lock:
            self._total = _folder_totals.setdefault(os.path.abspath(self.cache_dir), _FolderTotal())

        try:
            os.makedirs(self.cache_dir, exist_ok=True)
        except OSError as exc:
            logger.warning("Falha ao criar diretorio de cache '%s': %s", self.cache_dir, exc)

        threading.Thread(target=self.cleanup, daemon=True).start()

    def _get_path(self, key):
        hashed = hashlib.md5(key.encode("utf-8")).hexdigest()
        return os.path.join(self.cache_dir, hashed)

    def get(self, key):
        path = self._get_path(key)
        if not os.path.exists(path):
            return None
        try:
            os.utime(path, None)
            with open(path, "rb") as f:
                return f.read()
        except OSError as exc:
            logger.debug("Falha ao ler cache para key=%s: %s", key, exc)
            return None

    def set(self, key, data):
        if not data:
            return

        path = self._get_path(key)
        # gravação e total no mesmo lock da limpeza: regravar uma chave soma só a diferença
        with self._total.lock:
            if self._total.bytes is None:
                self._total.bytes = sum(size for _path, _mtime, size in self._iter_cache_files())
            before = self._file_size(path)
            try:
                with open(path, "wb") as f:
                    f.write(data)
            except OSError as exc:
                logger.debug("Falha ao gravar cache para key=%s: %s", key, exc)
            self._total.bytes += self._file_size(path) - before
            if 0 < self.max_disk_size_bytes < self._total.bytes:
                self._evict_by_size_limit(self._iter_cache_files())

    @staticmethod
    def _file_size(path):
        try:
            return os.path.getsize(path)
        except OSError:
            return 0

    def _iter_cache_files(self):
        try:
            file_names = os.listdir(self.cache_dir)
        except OSError:
            return []

        files = []
        for fname in file_names:
            path = os.path.join(self.cache_dir, fname)
            if not os.path.isfile(path):
                continue
            try:
                stat = os.stat(path)
            except OSError:
                continue
            files.append((path, stat.st_mtime, stat.st_size))
        return files

    def _evict_old_files(self, files):
        """Remove os vencidos e devolve os que ficaram."""
        cutoff = time.time() - (self.max_age_days * 86400)
        kept = []
        for entry in files:
            path, mtime, _size = entry
            if mtime < cutoff:
                try:
                    os.remove(path)
                    logger.debug("Cache removido por idade: %s", os.path.basename(path))
                    continue
                except OSError:
                    pass
            kept.append(entry)
        return kept

    def _evict_by_size_limit(self, files):
        """Acerta o total pelos arquivos reais e, acima do limite, remove os mais antigos."""
        current_size = sum(size for _path, _mtime, size in files)
        if 0 < self.max_disk_size_bytes < current_size:
            target = self.max_disk_size_bytes * self._SWEEP_TARGET
            for path, _mtime, size in sorted(files, key=lambda item: item[1]):  # LRU por mtime
                if current_size <= target:
                    break
                try:
                    os.remove(path)
                    current_size -= size
                    logger.debug("Cache removido por limite de disco: %s (%s bytes)", os.path.basename(path), size)
                except OSError:
                    continue
        self._total.bytes = current_size

    def cleanup(self):
        with self._total.lock:
            self._evict_by_size_limit(self._evict_old_files(self._iter_cache_files()))
