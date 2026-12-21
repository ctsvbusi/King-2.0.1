import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ErrorState } from './ErrorState';

export interface ModuleErrorBoundaryProps {
  moduleName: string;
  children: ReactNode;
  showTechnicalId?: boolean;
  onBack?: () => void;
  backLabel?: string;
  onReset?: () => void;
  compact?: boolean;
  silentFallback?: ReactNode;
}

interface ModuleErrorBoundaryState {
  hasError: boolean;
  errorId: string | null;
}

function generateSafeErrorId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `ERR-${rand}`;
}

/**
 * Independent React Error Boundary isolating failures to a single module, page,
 * or secondary component without taking down the rest of the application.
 * Never exposes stack traces, secrets, or personal data to end users.
 */
export class ModuleErrorBoundary extends Component<
  ModuleErrorBoundaryProps,
  ModuleErrorBoundaryState
> {
  public state: ModuleErrorBoundaryState = {
    hasError: false,
    errorId: null,
  };

  public static getDerivedStateFromError(): ModuleErrorBoundaryState {
    return {
      hasError: true,
      errorId: generateSafeErrorId(),
    };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Log strictly non-sensitive module identifier in dev mode only
    if (import.meta.env?.DEV) {
      console.error(`[DJASSA ModuleBoundary] ${this.props.moduleName} (${this.state.errorId ?? 'ERR'})`);
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorId: null });
    this.props.onReset?.();
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      if (this.props.silentFallback !== undefined) {
        return this.props.silentFallback;
      }
      return (
        <div className={this.props.compact ? 'w-full' : 'w-full max-w-2xl mx-auto px-4 py-10'}>
          <ErrorState
            title={`Erreur dans « ${this.props.moduleName} »`}
            description="Ce module a rencontré un problème inattendu. Les autres sections de DJASSA continuent de fonctionner normalement."
            errorId={this.state.errorId ?? undefined}
            showTechnicalId={this.props.showTechnicalId}
            onRetry={this.handleRetry}
            onBack={this.props.onBack}
            backLabel={this.props.backLabel}
            compact={this.props.compact}
          />
        </div>
      );
    }

    return this.props.children;
  }
}
