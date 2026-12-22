import { Component } from 'react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || '畫面發生未預期的渲染錯誤',
    };
  }

  componentDidCatch(error, info) {
    console.error('[DocMeet ErrorBoundary]', error, info);
  }

  handleRecover = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            background: 'var(--bg-canvas, #f6f4ef)',
          }}
        >
          <div
            style={{
              maxWidth: 440,
              width: '100%',
              background: '#ffffff',
              border: '1px solid #e2ddd4',
              borderRadius: 14,
              padding: 24,
              boxShadow: '0 8px 28px rgba(0,0,0,0.08)',
              textAlign: 'center',
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: 18, color: '#1a2022' }}>
              畫面暫時發生異常
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: 13.5, color: '#5c666a', lineHeight: 1.6 }}>
              會議資料與連線憑證仍保留在瀏覽器中，不會遺失。請點擊下方按鈕恢復畫面：
              <br />
              <span style={{ fontSize: 12, color: '#9ca3af' }}>{this.state.message}</span>
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={this.handleRecover}
              >
                立即恢復畫面
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => window.location.reload()}
              >
                重新整理網頁
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
