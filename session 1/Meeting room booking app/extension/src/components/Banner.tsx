import type { UiMessage } from '../types';

export function Banner({ message }: { message: UiMessage | null }) {
  if (!message) return null;
  return (
    <div className={`banner banner-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
      {message.text}
    </div>
  );
}

export function LoadingLine({ text = 'Loading…' }: { text?: string }) {
  return <div className="muted small">{text}</div>;
}
