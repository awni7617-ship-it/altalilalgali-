import { Glyph } from '../studio/icons';

/** Small notice for other pages when Claude can't build right now. */
export function ConnectHint({ message, navigate }: { message?: string; navigate: (to: string) => void }) {
  return (
    <div className="notice warn connect-hint">
      <Glyph name="link" size={16} />
      <span>{message ?? 'Connect your Claude to start building.'} You can still build by hand.</span>
      <button className="btn" onClick={() => navigate('/connect')}>
        Connect
      </button>
    </div>
  );
}
