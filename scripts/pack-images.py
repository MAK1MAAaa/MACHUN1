"""Build the checked-in WebP archives. Only needed when updating artwork."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
import re
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ASSETS = Path(__file__).resolve().parents[1] / "src" / "assets"
OUTPUT = ASSETS / "image-packs"


def pack(folder, pattern):
    # Fixed timestamps and sorted entries make a no-op rebuild byte-identical.
    data = BytesIO()
    with ZipFile(data, "w", compression=ZIP_DEFLATED, allowZip64=False) as archive:
        for path in sorted((ASSETS / folder).glob("*.webp")):
            image = path.read_bytes()
            if (not re.fullmatch(pattern, path.name) or image[:4] != b"RIFF"
                    or image[8:12] != b"WEBP" or len(image) > 1024 * 1024):
                raise ValueError(f"无效的图片或文件名 {path}")
            info = ZipInfo(path.name)
            info.create_system = 3
            archive.writestr(info, image, compress_type=ZIP_DEFLATED, compresslevel=9)

    files = []
    with ZipFile(data) as archive:
        for entry in archive.infolist():
            # Both clients read raw DEFLATE blocks using the same ZIP offsets.
            with archive.open(entry) as source:
                offset = data.tell()
                if source.read() != (ASSETS / folder / entry.filename).read_bytes():
                    raise ValueError(entry.filename)
            files.append(dict(name=entry.filename, offset=offset, length=entry.compress_size, size=entry.file_size))
    if not files:
        raise ValueError(f"没有找到 {folder} 的 WebP 素材")
    names = {file["name"] for file in files}
    if folder == "jackets":
        ids = {chart["id"] for region in ("cn", "jp") for chart in
               json.loads((ASSETS.parent / "data" / region / "catalog.json").read_text(encoding="utf-8"))}
        unmatched = {f"{song_id}.webp" for song_id in ids} ^ names
        if unmatched:
            raise ValueError(f"曲库与曲绘不匹配 {sorted(unmatched)}")
    else:
        versions = {name.rsplit("-", 1)[0] for name in names}
        needed = {f"{version}-{plate}.webp" for version in versions for plate in ("spirit", "tribute", "legend")}
        previous = OUTPUT / "trophies.json"
        if previous.exists():
            needed.update(file["name"] for file in json.loads(previous.read_text(encoding="utf-8"))["files"])
        if needed - names:
            raise ValueError(f"称号牌面缺失 {sorted(needed - names)}")
    content = data.getvalue()
    manifest = dict(sha256=sha256(content).hexdigest(), files=files)
    return content, manifest


if __name__ == "__main__":
    packs = {
        "jackets": pack("jackets", r"[0-9]+\.webp"),
        "trophies": pack("trophies", r"[a-z0-9-]+-(spirit|tribute|legend)\.webp"),
    }
    OUTPUT.mkdir(exist_ok=True)
    for folder, (content, manifest) in packs.items():
        (OUTPUT / f"{folder}.zip").write_bytes(content)
        (OUTPUT / f"{folder}.json").write_bytes((json.dumps(manifest, indent=2) + "\n").encode())
        print(f"{folder}  {len(manifest['files'])} WebP  {len(content):,} bytes")
