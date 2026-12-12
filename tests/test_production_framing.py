"""Production framing uses upright pixels and measures the marked area."""
import pytest
from PIL import Image

from daguerre_hoard.production_framing import measure
from daguerre_hoard.library import ValidationError


@pytest.mark.parametrize('orientation', [1, 2, 3, 4, 5, 6, 7, 8])
def test_oriented_frame_and_right_edge(tmp_path, orientation):
    path = tmp_path / 'oriented.jpg'
    exif = Image.Exif()
    exif[274] = orientation
    Image.new('RGB', (1600, 800) if orientation < 5 else (800, 1600)).save(path, exif=exif)
    report = measure(path, [.875, 0, 1, 1])
    assert report['size'] == [1600, 800]
    assert [choice['format'] for choice in report['choices']] == ['16:9', '1:1', '4:5', '9:16']
    portrait = report['choices'][-1]
    assert portrait['center']['lost_pct'] == 100
    assert portrait['subject'] == {'box': [1150, 0, 1600, 800], 'clipped': False, 'lost_pct': 0}


def test_mark_larger_than_frame_is_not_reported_as_protected(tmp_path):
    path = tmp_path / 'wide.png'
    Image.new('RGB', (1600, 800)).save(path)
    report = measure(path, [0, 0, 1, 1])
    square = report['choices'][1]
    assert square['subject']['clipped']
    assert square['subject']['lost_pct'] == 50


def test_decimal_bounds_align_to_exact_pixels(tmp_path):
    path = tmp_path / 'exact.png'
    Image.new('RGB', (100, 42)).save(path)
    square = measure(path, [.29, 0, .71, 1])['choices'][1]
    assert not square['center']['clipped']
    assert square['center']['box'] == [29, 0, 71, 42]


@pytest.mark.parametrize('box', [[], [.1, 0, .1, 1], [-.1, 0, 1, 1], [0, 0, 1, 1.01],
                                 [0, 1, 1, 0], [0, 0, float('nan'), 1]])
def test_invalid_subject_rejected_before_decode(tmp_path, box):
    with pytest.raises(ValidationError):
        measure(tmp_path / 'not-read.jpg', box)
