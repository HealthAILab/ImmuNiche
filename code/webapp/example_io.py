"""Read NPZ inputs stored as one file or contiguous binary segments."""
from io import BytesIO
from pathlib import Path
from scipy import sparse


def load_counts(path):
    path = Path(path)
    if path.exists():
        return sparse.load_npz(path)
    parts = sorted(path.parent.glob(path.name + '.part[0-9][0-9][0-9]'))
    if not parts:
        raise FileNotFoundError(f'Counts not found: {path.name}')
    if [part.name for part in parts] != [f'{path.name}.part{i:03d}' for i in range(len(parts))]:
        raise ValueError('Count segments must be complete and contiguous')
    return sparse.load_npz(BytesIO(b''.join(part.read_bytes() for part in parts)))


def restore_analysis(path):
    """Expand the compressed public example once when the application starts."""
    import gzip
    path = Path(path)
    archive = path.with_suffix(path.suffix + '.gz')
    if not archive.exists() or (path.exists() and path.stat().st_mtime_ns >= archive.stat().st_mtime_ns):
        return
    temporary = path.with_suffix('.json.tmp')
    with gzip.open(archive, 'rb') as source:
        temporary.write_bytes(source.read())
    temporary.replace(path)
