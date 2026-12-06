import React from 'react';
import { Alert, AlertTitle, Button, Stack } from '@mui/material';
import { appendEvent, collectReport, recordFailure, saveReport } from '../lib/diagnostics';
import type { AppFailure } from '../api';
import ErrorNotice from './ErrorNotice';

interface Props {
  /** Заголовок экрана отказа. По умолчанию — отказ всего окна. */
  title?: string;
  /** Что пыталось отобразиться: уходит в диагностику вместе с номером сбоя. */
  operation?: string;
  /** Отказ части формы мягче отказа окна: остальная форма работает. */
  severity?: 'error' | 'warning';
  /** Возврат к загрузке документа. Без него кнопка не показывается. */
  onReset?: (() => void) | undefined;
  /** Перезагрузка окна: для границы секции не нужна. */
  reloadable?: boolean;
}

/**
 * Граница ошибок: падает поддерево, а не всё окно. Ставится и на окно целиком,
 * и на каждую секцию формы — ошибка одной секции не должна уносить остальные.
 */
export default class DiagnosticsBoundary extends React.Component<
  React.PropsWithChildren<Props>,
  { error: unknown; failure: AppFailure | null; saving: boolean; saved: string }
> {
  override state: {
    error: unknown;
    failure: AppFailure | null;
    saving: boolean;
    saved: string;
  } = {
    error: null,
    failure: null,
    saving: false,
    saved: '',
  };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    const operation = this.props.operation || 'Отображение экрана';
    const failure = recordFailure(error, this.props.title || 'Не удалось отобразить экран.');
    if (info.componentStack)
      appendEvent({
        time: new Date().toISOString(),
        component: 'interface',
        level: 'error',
        message: info.componentStack,
        incidentId: failure.incidentId,
        operation,
      });
    this.setState({ failure });
  }

  /** Сохранение отчёта прямо с экрана отказа: диалог «Подробности» может не открыться. */
  private saveLog = () => {
    this.setState({ saving: true, saved: '' });
    void collectReport()
      .then(saveReport)
      .then((done) => this.setState({ saved: done ? 'Отчёт сохранён.' : 'Сохранение отменено.' }))
      .catch(() => this.setState({ saved: 'Не удалось сохранить отчёт.' }))
      .finally(() => this.setState({ saving: false }));
  };

  override render() {
    if (!this.state.error) return this.props.children;
    const { title, onReset, reloadable = true, severity = 'error' } = this.props;
    return (
      <Alert severity={severity}>
        <AlertTitle>{title || 'Что-то пошло не так.'}</AlertTitle>
        {this.state.failure ? (
          <ErrorNotice error={this.state.failure} />
        ) : (
          'Не удалось отобразить экран.'
        )}
        <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap' }}>
          {onReset && <Button onClick={onReset}>Вернуться к загрузке</Button>}
          <Button onClick={this.saveLog} disabled={this.state.saving}>
            Сохранить отчёт
          </Button>
          {reloadable && (
            <Button onClick={() => window.location.reload()}>Перезагрузить приложение</Button>
          )}
        </Stack>
        {this.state.saved}
      </Alert>
    );
  }
}
