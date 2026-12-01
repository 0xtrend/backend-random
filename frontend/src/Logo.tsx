/** Ferris-wheel logo: each car is a wallet ball. The wheel turns slowly. */
export default function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M32 27 L18 60 M32 27 L46 60" stroke="#9a6bff" strokeWidth="3.2" strokeLinecap="round"/><path d="M12 60 H52" stroke="#9a6bff" strokeWidth="3.2" strokeLinecap="round"/>
      <g className="wheel"><circle cx="32" cy="27" r="21" fill="none" stroke="#ffc21a" strokeWidth="2.6"/><circle cx="32" cy="27" r="15" fill="none" stroke="#ffc21a" strokeOpacity=".45" strokeWidth="1.2"/><g stroke="#ffd25e" strokeOpacity=".7" strokeWidth="1.2"><line x1="32" y1="27" x2="53.00" y2="27.00"/><line x1="32" y1="27" x2="46.85" y2="41.85"/><line x1="32" y1="27" x2="32.00" y2="48.00"/><line x1="32" y1="27" x2="17.15" y2="41.85"/><line x1="32" y1="27" x2="11.00" y2="27.00"/><line x1="32" y1="27" x2="17.15" y2="12.15"/><line x1="32" y1="27" x2="32.00" y2="6.00"/><line x1="32" y1="27" x2="46.85" y2="12.15"/></g><circle cx="51.40" cy="35.04" r="4.6" fill="#ff4f7b"/><circle cx="40.04" cy="46.40" r="4.6" fill="#ffc21a"/><circle cx="23.96" cy="46.40" r="4.6" fill="#2fd47f"/><circle cx="12.60" cy="35.04" r="4.6" fill="#3b9cff"/><circle cx="12.60" cy="18.96" r="4.6" fill="#9a6bff"/><circle cx="23.96" cy="7.60" r="4.6" fill="#ff8a2a"/><circle cx="40.04" cy="7.60" r="4.6" fill="#22d3ee"/><circle cx="51.40" cy="18.96" r="4.6" fill="#f5f5fa"/></g>
      <circle cx="32" cy="27" r="4" fill="#ffc21a" stroke="#1b1440" strokeWidth="1.5"/>
    </svg>
  );
}
