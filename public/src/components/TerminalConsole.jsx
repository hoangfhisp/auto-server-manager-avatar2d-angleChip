/**
 * TerminalConsole Component (Presentation Layer)
 * Porsche & Apple Precision Terminal Window with Unified Theme & Vector Icons
 */
window.TerminalConsole = React.memo(function TerminalConsole({
  logs = [],
  accounts = [],
  logFilter,
  setLogFilter,
  autoScroll,
  setAutoScroll,
  terminalRef,
  isAnyRunning,
  onStartAllFile,
  onStopAll,
  onRestartAll,
  onClearLogs,
  onDownloadLogs
}) {
  const accountUsernames = Array.from(new Set(accounts.map(a => a.username))).filter(Boolean);

  const classifyLog = (type, text = '') => {
    if (type === 'error' || type === 'err' || text.includes('❌') || text.includes('Error:') || text.includes('LỖI') || text.includes('MẬT KHẨU')) return 'error';
    if (type === 'warn' || text.includes('⚠️') || text.includes('CẢNH BÁO') || text.includes('BẢO TRÌ') || text.includes('MẤT KẾT NỐI') || text.includes('ĐÓNG SOCKET')) return 'warn';
    if (text.includes('💬') || text.includes('[POPUP GAME]')) return 'popup';
    if (text.includes('🔄') || text.includes('[TỰ ĐỘNG ĐĂNG NHẬP') || text.includes('khởi động lại') || text.includes('RESET DỮ LIỆU')) return 'retry';
    if (type === 'success' || text.includes('✅') || text.includes('🎉') || text.includes('THÀNH CÔNG') || text.includes('HOÀN THÀNH') || text.includes('MỤC TIÊU')) return 'success';
    if (text.includes('💎') || text.includes('KIM CƯƠNG') || text.includes('Đào Khoáng') || text.includes('KCX') || text.includes('NHB') || text.includes('🪨') || text.includes('BÁN ĐÁ') || text.includes('Bán Đá')) return 'diamond';
    if (text.includes('🎣') || text.includes('CÂU CÁ') || text.includes('cần câu') || text.includes('vé câu') || text.includes('cá cắn') || text.includes('Câu Cá')) return 'fish';
    if (text.includes('🌾') || text.includes('FARM') || text.includes('nông trại') || text.includes('chăm farm') || text.includes('thu hoạch') || text.includes('Về Farm') || text.includes('Nông sản') || text.includes('Cây trồng')) return 'farm';
    if (type === 'info' || text.includes('🚀') || text.includes('[QUY TRÌNH]') || text.includes('Đang kết nối') || text.includes('PROXY SETUP') || text.includes('🔍') || text.includes('DIAGNOSTIC')) return 'info';
    if (type === 'system' || text.includes('[System]')) return 'system';
    return type || 'out';
  };

  const getTagBadge = (text = '', type = '') => {
    const lower = text.toLowerCase();
    if (lower.includes('đăng nhập thành công') || lower.includes('vào game thành công') || lower.includes('đang treo online')) {
      return { tag: 'ONLINE', className: 'log-tag-success' };
    }
    if (type === 'event' || lower.includes('sự kiện') || lower.includes('🎁') || lower.includes('[sự kiện') || lower.includes('vật phẩm') || lower.includes('event')) {
      return { tag: 'SỰ KIỆN', className: 'log-tag-event' };
    }
    if (lower.includes('kim cương') || lower.includes('đào khoáng') || lower.includes('bán đá') || lower.includes('kcx') || lower.includes('nhb') || lower.includes('💎') || lower.includes('🪨')) {
      return { tag: 'ĐÁ/KC', className: 'log-tag-ore' };
    }
    if (lower.includes('câu cá') || lower.includes('mua vé') || lower.includes('vé câu') || lower.includes('giật cần') || lower.includes('cá cắn') || lower.includes('🎣')) {
      return { tag: 'CÂU CÁ', className: 'log-tag-fish' };
    }
    if (lower.includes('em bé') || lower.includes('chăm em bé') || lower.includes('👶')) {
      return { tag: 'BABY', className: 'log-tag-ore' };
    }
    if (lower.includes('chuyển map') || lower.includes('giữ kết nối') || lower.includes('🗺️') || lower.includes('📡') || lower.includes('duy trì kết nối')) {
      return { tag: 'KẾT NỐI', className: 'log-tag-network' };
    }
    if (lower.includes('auto farm') || lower.includes('chăm sóc') || lower.includes('thu hoạch') || lower.includes('gieo hạt') || lower.includes('nông trại') || lower.includes('🌾')) {
      return { tag: 'FARM', className: 'log-tag-farm' };
    }
    if (type === 'error' || type === 'err' || lower.includes('mất kết nối') || lower.includes('lỗi') || lower.includes('bảo trì') || lower.includes('❌') || lower.includes('⚠️')) {
      return { tag: 'LỖI', className: 'log-tag-error' };
    }
    if (type === 'info' || lower.includes('kết nối') || lower.includes('đăng nhập') || lower.includes('máy chủ') || lower.includes('quy trình') || lower.includes('proxy') || lower.includes('🚀') || lower.includes('chờ kết nối lại') || lower.includes('📡') || lower.includes('duy trì')) {
      return { tag: 'KẾT NỐI', className: 'log-tag-network' };
    }
    return { tag: 'BOT', className: 'log-tag-bot' };
  };

  const parseTerminalLog = (log) => {
    let rawText = String(log.text || '').trim();
    let username = log.username || '';
    let cleanText = rawText;

    const bracketMatch = cleanText.match(/^\[([a-zA-Z0-9_.-]{3,25})\]\s*(.*)$/);
    if (bracketMatch) {
      username = bracketMatch[1];
      cleanText = bracketMatch[2];
    }

    if (cleanText.startsWith('QUY TRÌNH->')) {
      cleanText = cleanText.replace(/^QUY TRÌNH->\s*/, '');
    }

    const tagBadge = getTagBadge(cleanText || rawText, log.type);

    return { username, text: cleanText, tagBadge };
  };

  const renderLogMessage = (rawText = '') => {
    if (!rawText) return '';
    const emojiRegex = /(🎁|🌾|👶|✅|💬|🔄|⏳|⏹️|⏹|🚀|❌|⚠️|🎣|💎|🪨|📡|🗺️)/g;
    const parts = rawText.split(emojiRegex);
    if (parts.length <= 1) return rawText;

    return (
      <span>
        {parts.map((part, i) => {
          if (part === '🎁') return <window.Icon key={i} name="gift" size={13} color="#e599ff" className="log-inline-icon" />;
          if (part === '🌾') return <window.Icon key={i} name="wheat" size={13} color="var(--apple-green)" className="log-inline-icon" />;
          if (part === '👶') return <window.Icon key={i} name="baby" size={13} color="var(--apple-orange)" className="log-inline-icon" />;
          if (part === '✅') return <window.Icon key={i} name="checkCircle" size={13} color="var(--apple-green)" className="log-inline-icon" />;
          if (part === '💬') return <window.Icon key={i} name="message" size={13} color="var(--apple-gold)" className="log-inline-icon" />;
          if (part === '🔄') return <window.Icon key={i} name="refresh" size={13} color="var(--apple-orange)" className="log-inline-icon" />;
          if (part === '⏳') return <window.Icon key={i} name="clock" size={13} color="var(--apple-orange)" className="log-inline-icon" />;
          if (part === '⏹️' || part === '⏹') return <window.Icon key={i} name="stop" size={13} color="var(--apple-red)" className="log-inline-icon" />;
          if (part === '🚀') return <window.Icon key={i} name="zap" size={13} color="var(--apple-blue)" className="log-inline-icon" />;
          if (part === '❌') return <window.Icon key={i} name="xCircle" size={13} color="var(--apple-red)" className="log-inline-icon" />;
          if (part === '⚠️') return <window.Icon key={i} name="alertTriangle" size={13} color="var(--apple-orange)" className="log-inline-icon" />;
          if (part === '🎣') return <window.Icon key={i} name="fish" size={13} color="var(--apple-teal)" className="log-inline-icon" />;
          if (part === '💎') return <window.Icon key={i} name="diamond" size={13} color="var(--apple-purple)" className="log-inline-icon" />;
          if (part === '🪨') return <window.Icon key={i} name="rock" size={13} color="var(--apple-orange)" className="log-inline-icon" />;
          if (part === '📡') return <window.Icon key={i} name="network" size={13} color="var(--apple-blue)" className="log-inline-icon" />;
          if (part === '🗺️') return <window.Icon key={i} name="map" size={13} color="var(--apple-blue)" className="log-inline-icon" />;
          return part;
        })}
      </span>
    );
  };

  const [isScrolledUp, setIsScrolledUp] = React.useState(false);

  React.useEffect(() => {
    if (!autoScroll || !terminalRef?.current) return;
    const raf = requestAnimationFrame(() => {
      if (terminalRef.current) {
        terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
        setIsScrolledUp(false);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [logs.length, autoScroll, logFilter, terminalRef]);

  const handleScroll = (e) => {
    const el = e.target;
    if (!el) return;
    const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 35;
    setIsScrolledUp(!isAtBottom);
  };

  const handleToggleAutoScroll = () => {
    const nextState = !autoScroll;
    setAutoScroll(nextState);
    if (nextState && terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
      setIsScrolledUp(false);
    }
  };

  const handleScrollToBottom = () => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
      setIsScrolledUp(false);
    }
  };

  return (
    <section className="console-card">
      <div className="console-header">
        <div className="console-title">
          <span className="terminal-dots">
            <span className="dot dot-red"></span>
            <span className="dot dot-yellow"></span>
            <span className="dot dot-green"></span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <window.Icon name="terminal" size={15} color="var(--text-tertiary)" />
            <h3>Terminal Console</h3>
          </div>
        </div>

        {/* Action Toolbar Controls with Vector Icons */}
        <div className="action-toolbar">
          <window.CustomSelect
            compact={true}
            className="terminal-filter-select"
            value={logFilter}
            onChange={(val) => setLogFilter(val)}
            options={[
              { value: 'all', label: 'Tất cả tài khoản' },
              ...accountUsernames.map(u => ({ value: u, label: u }))
            ]}
          />

          {/* Auto Scroll Lock/Toggle Button */}
          <button
            type="button"
            className={`btn btn-sm ${autoScroll ? 'btn-active' : 'btn-secondary'}`}
            onClick={handleToggleAutoScroll}
            title={autoScroll ? 'Tự động cuộn: Đang BẬT (Nhấn để tạm dừng)' : 'Tự động cuộn: Đang TẮT (Nhấn để bật lại)'}
            style={{ gap: '5px', fontSize: '0.74rem' }}
          >
            <window.Icon
              name={autoScroll ? 'arrow-down' : 'pause'}
              size={12}
              color={autoScroll ? 'var(--apple-blue)' : 'var(--text-tertiary)'}
            />
            <span>{autoScroll ? 'Tự Cuộn' : 'Dừng Cuộn'}</span>
          </button>

          {/* Grouped Batch Run Controls */}
          <div className="segmented-control">
            {isAnyRunning ? (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ borderRadius: '999px', gap: '5px' }}
                onClick={onStopAll}
                title="Dừng toàn bộ bot trong File"
              >
                <window.Icon name="stop" size={13} /> Dừng File
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-success"
                style={{ borderRadius: '999px', gap: '5px' }}
                onClick={onStartAllFile}
                title="Khởi chạy toàn bộ bot trong File"
              >
                <window.Icon name="play" size={13} /> Chạy File
              </button>
            )}

            <button
              type="button"
              className="btn btn-sm"
              disabled={!isAnyRunning}
              onClick={onRestartAll}
              title="Khởi động lại toàn bộ bot"
              style={{ opacity: !isAnyRunning ? 0.4 : 1 }}
            >
              <window.Icon name="refresh" size={13} />
            </button>
          </div>

          {/* Utility Tools */}
          <div className="segmented-control">
            <button
              type="button"
              className="btn btn-sm"
              onClick={onClearLogs}
              title="Xóa log trên màn hình"
            >
              <window.Icon name="trash" size={13} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onDownloadLogs}
              title="Tải file log về máy"
            >
              <window.Icon name="download" size={13} />
            </button>
          </div>
        </div>
      </div>

      <div className="terminal-container" ref={terminalRef} onScroll={handleScroll} style={{ position: 'relative' }}>
        <div className="log-list">
          {logs.length === 0 ? (
            <div className="log-item log-system">
              <span className="log-time">[System]</span>
              <span className="log-msg">Chưa có nhật ký hoạt động. Hãy nhấn Treo Nick để bắt đầu...</span>
            </div>
          ) : (
            logs.map((l, idx) => {
              const logClass = classifyLog(l.type, l.text);
              const { username, text, tagBadge } = parseTerminalLog(l);
              const key = l.id || `${l.timestamp || ''}-${idx}-${(l.text || '').slice(0, 15)}`;
              return (
                <div key={key} className={`log-item log-${logClass}`}>
                  <div className="log-meta-group">
                    <span className="log-time">[{l.timestamp || '--:--:--'}]</span>
                    <span className={`log-tag-badge ${tagBadge.className}`}>{tagBadge.tag}</span>
                    {username && (
                      <span className="log-user-badge">[{username}]</span>
                    )}
                  </div>
                  <span className="log-msg">{renderLogMessage(text)}</span>
                </div>
              );
            })
          )}
        </div>

        {/* Floating Scroll to Bottom pill when user scrolled up */}
        {isScrolledUp && (
          <button
            type="button"
            className="terminal-scroll-bottom-pill"
            onClick={handleScrollToBottom}
            title="Cuộn xuống log mới nhất"
          >
            <window.Icon name="arrow-down" size={12} color="var(--apple-blue)" />
            <span>Mới nhất</span>
          </button>
        )}
      </div>
    </section>
  );
}, (prev, next) =>
  prev.logs === next.logs &&
  prev.logFilter === next.logFilter &&
  prev.autoScroll === next.autoScroll &&
  prev.isAnyRunning === next.isAnyRunning &&
  (prev.accounts?.length || 0) === (next.accounts?.length || 0) &&
  prev.onStartAllFile === next.onStartAllFile &&
  prev.onStopAll === next.onStopAll &&
  prev.onRestartAll === next.onRestartAll &&
  prev.onClearLogs === next.onClearLogs &&
  prev.onDownloadLogs === next.onDownloadLogs
);
