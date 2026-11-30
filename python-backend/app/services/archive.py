"""Сборка ZIP с готовыми актами: одно место вместо трёх копий."""
import logging
import tempfile
import zipfile
from pathlib import Path

from archive_name import archive_name_for_documents

logger = logging.getLogger(__name__)


def build(generator, ids) -> tuple:
    """Временный ZIP с документами по списку и человеческое имя архива.

    Отсутствующий на диске документ пропускается молча: архив из остальных
    полезнее отказа целиком.
    """
    with tempfile.NamedTemporaryFile(delete=False, suffix=".zip") as temp_zip:
        zip_path = Path(temp_zip.name)

    generated_dir = generator.generated_dir
    положено = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as архив:
        for doc_id in ids:
            file_path = generated_dir / f"{doc_id}.docx"
            if not file_path.exists():
                continue
            сведения = generator.document_meta(doc_id)
            имя_акта = сведения.get("document_name", f"document_{doc_id}")
            архив.write(file_path, f"{имя_акта}.docx")
            положено += 1

    имя = archive_name_for_documents(generator.documents_store(ids), ids) + ".zip"
    logger.info("Архив собран: документов %d из %d", положено, len(ids))
    return zip_path, имя
