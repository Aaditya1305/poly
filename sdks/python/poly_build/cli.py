import hashlib
import hmac
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

VERSION = "0.7.2"
REPO = "RitualDev-Lab/poly"
HTTP_TIMEOUT = 30


def get_platform_asset():
    system = platform.system().lower()
    machine = platform.machine().lower()

    if system == "linux":
        if machine in ("arm64", "aarch64"):
            return "poly-linux-arm64.tar.gz", "tar.gz", "poly"
        return "poly-linux-x64.tar.gz", "tar.gz", "poly"
    elif system == "darwin":
        if machine in ("arm64", "aarch64"):
            return "poly-darwin-arm64.tar.gz", "tar.gz", "poly"
        return "poly-darwin-x64.tar.gz", "tar.gz", "poly"
    elif system == "windows":
        if machine in ("arm64", "aarch64"):
            raise RuntimeError(
                f"Unsupported architecture '{machine}' on Windows: "
                "pre-built Windows ARM64 binaries are not currently available."
            )
        return "poly-windows-x64.zip", "zip", "poly.exe"
    else:
        raise RuntimeError(f"Unsupported operating system: {system}")


def parse_checksums(checksums_text):
    """Parse sha256sum-formatted checksums.txt content into {filename: sha256_hex}."""
    checksums = {}
    for raw_line in checksums_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            continue
        digest, raw_name = parts[0].lower(), parts[1].strip()
        if len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest):
            continue
        filename = Path(raw_name.lstrip("*")).name
        if filename:
            checksums[filename] = digest
    return checksums


def fetch_expected_checksum(checksums_url, asset_name, timeout=HTTP_TIMEOUT):
    """Fetch checksums.txt and return the expected SHA-256 hex digest for asset_name."""
    req = urllib.request.Request(
        checksums_url,
        headers={"User-Agent": f"poly-build/{VERSION}"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        text = resp.read().decode("utf-8")

    checksums = parse_checksums(text)
    if asset_name not in checksums:
        raise RuntimeError(
            f"Missing SHA-256 checksum for '{asset_name}' in {checksums_url}"
        )
    return checksums[asset_name]


def compute_sha256(file_path):
    """Compute lowercase hexadecimal SHA-256 digest of a file."""
    hasher = hashlib.sha256()
    with open(file_path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.hexdigest().lower()


def verify_sha256(file_path, expected_sha256):
    """Verify file SHA-256 digest matches expected_sha256; raise RuntimeError on mismatch."""
    if not expected_sha256 or len(expected_sha256.strip()) != 64:
        raise RuntimeError(f"Invalid expected SHA-256 checksum for '{file_path.name}'")
    actual = compute_sha256(file_path)
    if not hmac.compare_digest(actual, expected_sha256.strip().lower()):
        raise RuntimeError(
            f"SHA-256 checksum mismatch for '{file_path.name}': "
            f"expected {expected_sha256.strip().lower()}, got {actual}"
        )


def _validate_archive_member_path(member_name, dest_resolved):
    """Validate that an archive member path cannot escape dest_resolved."""
    if not member_name or "\x00" in member_name:
        raise RuntimeError(f"Unsafe archive entry path: {member_name!r}")

    norm_posix = member_name.replace("\\", "/")
    if (
        member_name.startswith(("/", "\\"))
        or os.path.isabs(member_name)
        or (len(member_name) >= 2 and member_name[1] == ":" and member_name[0].isalpha())
        or ".." in norm_posix.split("/")
    ):
        raise RuntimeError(f"Unsafe archive entry path traversal: '{member_name}'")

    target_resolved = (dest_resolved / member_name).resolve()
    try:
        target_resolved.relative_to(dest_resolved)
    except ValueError as exc:
        raise RuntimeError(
            f"Archive entry '{member_name}' escapes destination directory"
        ) from exc


def validate_tar_members(tar, dest_dir):
    """Explicit member validation for Python < 3.12 tar extraction."""
    dest_resolved = Path(dest_dir).resolve()
    for member in tar.getmembers():
        if member.issym() or member.islnk() or member.isdev():
            raise RuntimeError(
                f"Unsafe tar entry '{member.name}': links and device files are not allowed"
            )
        _validate_archive_member_path(member.name, dest_resolved)


def safe_extract_tar(tar, dest_dir):
    """Extract tar archive safely using member checks and filter='data' on Python 3.12+."""
    validate_tar_members(tar, dest_dir)
    if sys.version_info >= (3, 12):
        tar.extractall(dest_dir, filter="data")
    else:
        tar.extractall(dest_dir)


def safe_extract_zip(z, dest_dir):
    """Extract zip archive after validating all member paths stay within dest_dir."""
    dest_resolved = Path(dest_dir).resolve()
    for info in z.infolist():
        _validate_archive_member_path(info.filename, dest_resolved)
    z.extractall(dest_dir)


def get_binary_path():
    asset_name, archive_type, binary_name = get_platform_asset()
    cache_dir = Path.home() / ".poly" / "bin" / VERSION
    cache_dir.mkdir(parents=True, exist_ok=True)
    binary_path = cache_dir / binary_name

    if not binary_path.exists():
        base_url = f"https://github.com/{REPO}/releases/download/v{VERSION}"
        url = f"{base_url}/{asset_name}"
        checksums_url = f"{base_url}/checksums.txt"
        sys.stderr.write(f"poly: downloading native standalone binary ({asset_name})...\n")
        archive_path = cache_dir / asset_name
        try:
            expected_sha256 = fetch_expected_checksum(
                checksums_url, asset_name, timeout=HTTP_TIMEOUT
            )

            req = urllib.request.Request(url, headers={"User-Agent": f"poly-build/{VERSION}"})
            with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp, open(
                archive_path, "wb"
            ) as f:
                shutil.copyfileobj(resp, f)

            verify_sha256(archive_path, expected_sha256)

            if archive_type == "tar.gz":
                with tarfile.open(archive_path, "r:gz") as tar:
                    safe_extract_tar(tar, cache_dir)
            elif archive_type == "zip":
                with zipfile.ZipFile(archive_path, "r") as z:
                    safe_extract_zip(z, cache_dir)

            if archive_path.exists():
                archive_path.unlink()

            if os.name != "nt":
                binary_path.chmod(0o755)
        except Exception as e:
            if archive_path.exists():
                archive_path.unlink()
            raise RuntimeError(f"Failed to download and unpack poly native binary: {e}")

    return binary_path


def main():
    try:
        bin_path = get_binary_path()
        args = [str(bin_path)] + sys.argv[1:]
        proc = subprocess.run(args)
        sys.exit(proc.returncode)
    except KeyboardInterrupt:
        sys.exit(130)
    except Exception as err:
        sys.stderr.write(f"poly error: {err}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
