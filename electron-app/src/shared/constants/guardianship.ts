// Органы опеки Ростова-на-Дону по районам приходят с бэкенда
// (guardianship_registry.py, эндпоинт GET /guardianship). Здесь только тип
// записи; загрузка — через useGuardianshipOffices (features/analysis/hooks).
export interface GuardianshipOffice {
  /** Район города: «Кировский», «Октябрьский» и т. д. */
  district: string;
  /** Наименование отдела образования. */
  NAME: string;
  /** Почтовый адрес отдела. */
  ADDRESS: string;
}
