from pathlib import Path

from dotenv import load_dotenv

# Load Course_Lecture_service/.env before core.settings reads os.environ.
# This package is imported first by manage.py, wsgi.py and asgi.py.
# override=False: variables already set in the environment win.
load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=False)
