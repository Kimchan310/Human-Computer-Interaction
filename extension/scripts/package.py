"""Build the unpacked-install download using only explicitly listed runtime files."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

extension = Path(__file__).resolve().parents[1]
destination = extension.parent / 'frontend/public/downloads/naver-export.zip'
files = ('manifest.json', 'background.js', 'config.js', 'content.js', 'upload.js', 'shared/content.js')
destination.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(destination, 'w', ZIP_DEFLATED) as archive:
    for name in files:
        archive.write(extension / name, name)
print(destination)
