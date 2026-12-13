import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error.message };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      let friendly = '일시적인 오류가 발생했습니다. 페이지를 새로고침해 주세요.';
      if (this.state.errorMessage.includes('Missing or insufficient permissions')) {
        friendly = '데이터 접근 권한이 없거나 인증 정보가 만료되었습니다. 다시 로그인해 주세요.';
      }
      return (
        <div className="min-h-screen bg-[#f8f6f3] flex items-center justify-center p-6">
          <div className="bg-white border border-[#e6e0d6] rounded-2xl p-6 max-w-md w-full text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-[#fff0f3] text-[#e14b64] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-[#1f1d1b]">문제가 발생했습니다</h2>
            <p className="text-sm text-[#6b665f] leading-relaxed">{friendly}</p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 bg-[#1f1d1b] text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-[#33302d] transition min-h-[44px]"
            >
              <RotateCcw className="w-4 h-4" />
              <span>새로고침</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
