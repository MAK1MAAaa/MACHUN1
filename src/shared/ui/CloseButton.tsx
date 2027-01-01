interface CloseButtonProps {
  label: string;
  onClick: () => void;
  autoFocus?: boolean;
  className?: string;
}

export function CloseButton({ label, onClick, autoFocus, className }: CloseButtonProps) {
  return (
    <button type="button" className={className ? `close-button ${className}` : "close-button"}
      aria-label={label} onClick={onClick} autoFocus={autoFocus}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );
}
