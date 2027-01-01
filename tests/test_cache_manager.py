import os
import tempfile
import time
import unittest
from unittest.mock import patch

from src.core.cache_manager import CacheManager


class TestCacheManager(unittest.TestCase):
    def test_evicts_oldest_file_when_size_limit_exceeded(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = CacheManager(cache_dir=tmp, max_age_days=30, max_disk_size_mb=0.0006)
            first_data = b"a" * 350
            second_data = b"b" * 350

            cache.set("first", first_data)
            time.sleep(0.02)  # ensure mtime ordering for LRU by mtime
            cache.set("second", second_data)
            cache.cleanup()

            self.assertIsNone(cache.get("first"))
            self.assertEqual(cache.get("second"), second_data)

    def test_cleanup_still_removes_expired_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = CacheManager(cache_dir=tmp, max_age_days=1, max_disk_size_mb=10)
            old_data = b"old-data"
            new_data = b"new-data"

            cache.set("old", old_data)
            cache.set("new", new_data)

            old_path = cache._get_path("old")
            expired_time = time.time() - (3 * 86400)
            os.utime(old_path, (expired_time, expired_time))

            cache.cleanup()

            self.assertIsNone(cache.get("old"))
            self.assertEqual(cache.get("new"), new_data)

    def _listings(self, action):
        with patch("src.core.cache_manager.os.listdir", side_effect=os.listdir) as listing:
            action()
        return listing.call_count

    def _size(self, folder):
        return sum(os.path.getsize(os.path.join(folder, name)) for name in os.listdir(folder))

    def test_writing_does_not_list_the_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = CacheManager(cache_dir=tmp, max_disk_size_mb=1)
            cache.cleanup()
            self.assertEqual(self._listings(lambda: [cache.set(f"k{i}", b"x" * 100) for i in range(50)]), 0)

    def test_rewriting_a_key_is_not_counted_twice(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = CacheManager(cache_dir=tmp, max_disk_size_mb=1000 / 1024 / 1024)
            cache.cleanup()
            cache.set("outra", b"y" * 300)
            for _ in range(20):
                cache.set("k", b"x" * 500)
            self.assertEqual(cache.get("outra"), b"y" * 300)

    def test_limit_holds_and_sweeps_are_rare(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = CacheManager(cache_dir=tmp, max_disk_size_mb=10_000 / 1024 / 1024)
            cache.cleanup()
            listings = self._listings(lambda: [cache.set(f"k{i}", b"x" * 100) for i in range(300)])
            self.assertLessEqual(self._size(tmp), 10_000)
            self.assertLess(listings, 30)

    def test_two_caches_in_the_same_folder_share_the_total(self):
        with tempfile.TemporaryDirectory() as tmp:
            first = CacheManager(cache_dir=tmp, max_disk_size_mb=1000 / 1024 / 1024)
            second = CacheManager(cache_dir=tmp, max_disk_size_mb=1000 / 1024 / 1024)
            first.cleanup()
            second.cleanup()
            for i in range(20):
                (first if i % 2 else second).set(f"k{i}", b"x" * 100)
                self.assertLessEqual(self._size(tmp), 1000)
