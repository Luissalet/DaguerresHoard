"""Build the complete photo client."""
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from daguerre_hoard.hoard_link import proc


def main():
    if hasattr(sys.stdout,'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8',errors='replace')
        sys.stderr.reconfigure(encoding='utf-8',errors='replace')
    npm='npm.cmd' if sys.platform=='win32' else 'npm'
    for arguments in ([npm,'ci'],[npm,'run','build']):
        result=proc.run(arguments,cwd=ROOT/'frontend',timeout=600,text=True)
        print(result.stdout,flush=True)
        if result.stderr: print(result.stderr,file=sys.stderr,flush=True)
        result.check_returncode()


if __name__=='__main__':main()
