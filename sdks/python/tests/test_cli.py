import hashlib
import io
import os
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SDK_ROOT = Path(__file__).resolve().parents[1]
if str(SDK_ROOT) not in sys.path:
    sys.path.insert(0, str(SDK_ROOT))

from poly_build import cli  # noqa: E402


class FakeHttpResponse:
    def __init__(self, data: bytes):
        self._buf = io.BytesIO(data)

    def read(self, amt=-1):
        return self._buf.read(amt)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self._buf.close()
        return False


def build_tar_gz(entries):
    """Create an in-memory .tar.gz archive from [(name, bytes_or_symlink_target, is_symlink)]."""
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for entry in entries:
            name = entry[0]
            payload = entry[1]
            is_symlink = entry[2] if len(entry) > 2 else False
            info = tarfile.TarInfo(name=name)
            if is_symlink:
                info.type = tarfile.SYMTYPE
                info.linkname = payload
                tar.addfile(info)
            else:
                info.size = len(payload)
                info.mode = 0o755
                tar.addfile(info, io.BytesIO(payload))
    return buf.getvalue()


class TestPlatformAsset(unittest.TestCase):
    def test_windows_arm64_raises_clear_error(self):
        for arch in ("ARM64", "aarch64"):
            with self.subTest(arch=arch):
                with patch("platform.system", return_value="Windows"), patch(
                    "platform.machine", return_value=arch
                ):
                    with self.assertRaises(RuntimeError) as ctx:
                        cli.get_platform_asset()
                    self.assertIn("Windows ARM64", str(ctx.exception))

    def test_windows_amd64_returns_x64_zip(self):
        with patch("platform.system", return_value="Windows"), patch(
            "platform.machine", return_value="AMD64"
        ):
            self.assertEqual(
                cli.get_platform_asset(),
                ("poly-windows-x64.zip", "zip", "poly.exe"),
            )

    def test_linux_and_darwin_arm64(self):
        with patch("platform.system", return_value="Linux"), patch(
            "platform.machine", return_value="aarch64"
        ):
            self.assertEqual(
                cli.get_platform_asset(),
                ("poly-linux-arm64.tar.gz", "tar.gz", "poly"),
            )
        with patch("platform.system", return_value="Darwin"), patch(
            "platform.machine", return_value="arm64"
        ):
            self.assertEqual(
                cli.get_platform_asset(),
                ("poly-darwin-arm64.tar.gz", "tar.gz", "poly"),
            )


class TestChecksumsAndDownload(unittest.TestCase):
    def test_parse_checksums(self):
        sample = (
            "# comment\n"
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  poly-linux-x64.tar.gz\n"
            "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB *./poly-windows-x64.zip\n"
            "not-a-valid-line\n"
        )
        parsed = cli.parse_checksums(sample)
        self.assertEqual(parsed["poly-linux-x64.tar.gz"], "a" * 64)
        self.assertEqual(parsed["poly-windows-x64.zip"], "b" * 64)

    def test_verify_sha256_pass_and_fail(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "archive.tar.gz"
            content = b"poly-binary-bytes"
            target.write_bytes(content)
            good_digest = hashlib.sha256(content).hexdigest()

            cli.verify_sha256(target, good_digest)

            with self.assertRaises(RuntimeError) as ctx:
                cli.verify_sha256(target, "0" * 64)
            self.assertIn("checksum mismatch", str(ctx.exception).lower())

    def test_get_binary_path_verifies_checksum_and_uses_timeout(self):
        archive_bytes = build_tar_gz([("poly", b"#!/bin/sh\necho ok\n")])
        archive_sha = hashlib.sha256(archive_bytes).hexdigest()
        checksums_bytes = f"{archive_sha}  poly-linux-x64.tar.gz\n".encode("utf-8")

        seen_calls = []

        def fake_urlopen(req, timeout=None):
            seen_calls.append((req.full_url, timeout))
            if req.full_url.endswith("/checksums.txt"):
                return FakeHttpResponse(checksums_bytes)
            if req.full_url.endswith("/poly-linux-x64.tar.gz"):
                return FakeHttpResponse(archive_bytes)
            raise AssertionError(f"Unexpected URL: {req.full_url}")

        with tempfile.TemporaryDirectory() as fake_home:
            with patch("pathlib.Path.home", return_value=Path(fake_home)), patch(
                "platform.system", return_value="Linux"
            ), patch("platform.machine", return_value="x86_64"), patch(
                "urllib.request.urlopen", side_effect=fake_urlopen
            ):
                bin_path = cli.get_binary_path()
                self.assertTrue(bin_path.exists())
                self.assertEqual(bin_path.read_bytes(), b"#!/bin/sh\necho ok\n")
                self.assertFalse((bin_path.parent / "poly-linux-x64.tar.gz").exists())

        self.assertEqual(len(seen_calls), 2)
        for _, timeout in seen_calls:
            self.assertEqual(timeout, 30)

    def test_get_binary_path_fails_closed_on_checksum_mismatch(self):
        archive_bytes = build_tar_gz([("poly", b"tampered")])
        checksums_bytes = f"{'f' * 64}  poly-linux-x64.tar.gz\n".encode("utf-8")

        def fake_urlopen(req, timeout=None):
            self.assertEqual(timeout, 30)
            if req.full_url.endswith("/checksums.txt"):
                return FakeHttpResponse(checksums_bytes)
            return FakeHttpResponse(archive_bytes)

        with tempfile.TemporaryDirectory() as fake_home:
            with patch("pathlib.Path.home", return_value=Path(fake_home)), patch(
                "platform.system", return_value="Linux"
            ), patch("platform.machine", return_value="x86_64"), patch(
                "urllib.request.urlopen", side_effect=fake_urlopen
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    cli.get_binary_path()
                self.assertIn("checksum mismatch", str(ctx.exception).lower())

                cache_dir = Path(fake_home) / ".poly" / "bin" / cli.VERSION
                self.assertFalse((cache_dir / "poly").exists())
                self.assertFalse((cache_dir / "poly-linux-x64.tar.gz").exists())

    def test_get_binary_path_fails_closed_on_missing_checksum(self):
        checksums_bytes = b"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  other.tar.gz\n"

        def fake_urlopen(req, timeout=None):
            self.assertEqual(timeout, 30)
            return FakeHttpResponse(checksums_bytes)

        with tempfile.TemporaryDirectory() as fake_home:
            with patch("pathlib.Path.home", return_value=Path(fake_home)), patch(
                "platform.system", return_value="Linux"
            ), patch("platform.machine", return_value="x86_64"), patch(
                "urllib.request.urlopen", side_effect=fake_urlopen
            ):
                with self.assertRaises(RuntimeError) as ctx:
                    cli.get_binary_path()
                self.assertIn("Missing SHA-256 checksum", str(ctx.exception))


class TestSafeTarExtraction(unittest.TestCase):
    def _assert_blocks_unsafe_tar(self, entries, use_legacy_fallback=False):
        raw_tar = build_tar_gz(entries)
        with tempfile.TemporaryDirectory() as parent:
            dest = Path(parent) / "dest"
            dest.mkdir()
            tar_path = Path(parent) / "bad.tar.gz"
            tar_path.write_bytes(raw_tar)

            with tarfile.open(tar_path, "r:gz") as tar:
                if use_legacy_fallback:
                    with patch.object(cli.sys, "version_info", (3, 11, 0)):
                        with self.assertRaises(Exception):
                            cli.safe_extract_tar(tar, dest)
                else:
                    with self.assertRaises(Exception):
                        cli.safe_extract_tar(tar, dest)

            self.assertFalse((Path(parent) / "escaped.txt").exists())

    def test_rejects_traversal_absolute_and_symlink_in_modern_and_legacy_modes(self):
        unsafe_cases = [
            [("../escaped.txt", b"evil")],
            [("sub/../../escaped.txt", b"evil")],
            [("/tmp/poly_abs_evil.txt", b"evil")],
            [("evil_link", "../escaped.txt", True)],
        ]
        for entries in unsafe_cases:
            for legacy in (False, True):
                with self.subTest(entries=entries, legacy=legacy):
                    self._assert_blocks_unsafe_tar(entries, use_legacy_fallback=legacy)

    def test_extracts_valid_tar_in_both_modern_and_legacy_modes(self):
        raw_tar = build_tar_gz([("poly", b"hello-poly")])
        for legacy in (False, True):
            with self.subTest(legacy=legacy), tempfile.TemporaryDirectory() as tmp:
                dest = Path(tmp) / "dest"
                dest.mkdir()
                tar_path = Path(tmp) / "ok.tar.gz"
                tar_path.write_bytes(raw_tar)

                with tarfile.open(tar_path, "r:gz") as tar:
                    if legacy:
                        with patch.object(cli.sys, "version_info", (3, 11, 0)):
                            cli.safe_extract_tar(tar, dest)
                    else:
                        cli.safe_extract_tar(tar, dest)

                self.assertEqual((dest / "poly").read_bytes(), b"hello-poly")


if __name__ == "__main__":
    unittest.main()
