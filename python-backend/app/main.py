# Импорт настраивает UTF-8 потоков до любого вывода, поэтому стоит первым.
import stdio_encoding  # noqa: F401

# isort: split
import os
import sys
from pathlib import Path

import paths as app_paths
import uvicorn
from api.app_factory import create_app

app = create_app()

if __name__ == "__main__":
    try:
        # При запуске из exe (PyInstaller) — рабочая директория = папка с exe
        if getattr(sys, "frozen", False):
            os.chdir(Path(sys.executable).parent)

        # Записываемые каталоги — в data dir (в проде вне папки установки)
        app_paths.temp_dir()
        app_paths.generated_dir()

        if getattr(sys, "frozen", False):
            # Десктоп: бэкенд — чистый API-сервер на loopback, окно даёт Electron.
            uvicorn.run(app, host="127.0.0.1", port=8000, log_level="info")
        else:
            uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True, log_level="info")
    except KeyboardInterrupt:
        sys.exit(0)
