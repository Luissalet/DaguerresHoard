"""The complete native contract is data, not an engine startup."""
import subprocess
import sys


def test_complete_vector_discovery_creates_no_runtime_or_child(tmp_path):
    program = '''
import asyncio, json, os, subprocess, sys
from pathlib import Path
os.environ['DURER_DATA_DIR'] = sys.argv[1]
class ForbiddenProcess(subprocess.Popen):
    def __init__(self, *args, **kwargs):
        raise AssertionError('discovery started a child')
subprocess.Popen = ForbiddenProcess
from daguerre_hoard.studio_native.durer.durer_hoard.native import ROOT, catalog
from daguerre_hoard.studio_native.durer.durer_hoard.mcp_server import list_tools
c = catalog()
expected = json.loads((ROOT / 'native-catalog.json').read_text(encoding='utf-8'))
assert c['tools'] == expected['tools']
assert c['commands'] == expected['commands']
controls = ['illustration_list', 'illustration_create', 'illustration_inspect',
            'illustration_native_call', 'illustration_export', 'vectorcraft_catalog', 'durer_catalog']
aliases = [prefix + t['name'] for prefix in ('vectorcraft_', 'durer_') for t in expected['tools']]
assert sorted(tool.name for tool in asyncio.run(list_tools())) == sorted(controls + aliases)
assert not Path(sys.argv[1]).exists()
'''
    subprocess.run([sys.executable, '-c', program, str(tmp_path/'cold-vector')], check=True)
