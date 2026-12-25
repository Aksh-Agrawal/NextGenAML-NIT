/** The fine interlaced line-work printed on banknotes. */
const STRANDS = 18;
const PATHS = Array.from({ length: STRANDS }, (_, strand) => {
  const phase = (strand / STRANDS) * Math.PI * 2;
  const points = Array.from({ length: 151 }, (_, step) => {
    const x = step * 4;
    const envelope = 46 + 34 * Math.sin(x / 66);
    const y = 100 + envelope * Math.sin(x / 42 + phase) + 12 * Math.sin(x / 16 - phase);
    return `${x} ${y.toFixed(1)}`;
  });
  return `M${points.join("L")}`;
});

export function Guilloche() {
  return (
    <svg className="guilloche" viewBox="0 0 600 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {PATHS.map((path) => <path key={path} d={path} />)}
    </svg>
  );
}
