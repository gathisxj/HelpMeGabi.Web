"""Package the static portal with the public Render API origin."""
import json
import os
import re
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root / 'wwwroot'
if not (source / 'index.html').is_file():
    source = root / 'HelpMeGabi.Web' / 'wwwroot'
if not (source / 'index.html').is_file():
    sys.exit('Não foi encontrado o arquivo wwwroot/index.html do portal.')
destination = Path(sys.argv[1])
api_origin = os.environ.get('RENDER_API_URL', '').strip().rstrip('/')
host_pattern = r'https://[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+'
if not re.fullmatch(host_pattern, api_origin):
    sys.exit('Configure RENDER_API_URL com a origem HTTPS da API, sem /api.')

shutil.copytree(source, destination, dirs_exist_ok=True)
(destination / 'deployment.js').write_text(
    'window.HELPME_GABI_API_URL = ' + json.dumps(api_origin) + ';\n', encoding='utf-8'
)
index = destination / 'index.html'
policy = (
    "default-src 'self'; "
    f"connect-src 'self' {api_origin}; "
    "img-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'"
)
html = index.read_text(encoding='utf-8')
index.write_text(html.replace('<head>', f'<head>\n  <meta http-equiv="Content-Security-Policy" content="{policy}">', 1), encoding='utf-8')

