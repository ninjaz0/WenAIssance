const strokes = {
  rotate: "M20 9A8.5 8.5 0 1 0 20 16M20 3v6h-6",
  scale: "M4 4l16 16M4 10V4h6m10 10v6h-6",
  chat: "M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-6 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM7 9h10m-10 4h6",
  send: "m3 11 18-8-7 18-3-7-8-3ZM11 14 21 3",
  key: "M12 13a5 5 0 1 1-2-2l8-8h3v4h-3v3h-3zM7 16h.5",
  layers: "m3 8 9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  palette:
    "M12 3a9 9 0 1 0 0 18c3 0 2-3 2-4 0-3 7 1 7-5a9 9 0 0 0-9-9Z M7 12h.5 M10 8h.5 M15 8h.5 M17 12h.5",
  tune: "M4 7h4m4 0h8M4 17h8m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  undo: "M9 5 4 10l5 5M5 10h9a6 6 0 0 1 6 6v3",
  redo: "m15 5 5 5-5 5m4-5h-9a6 6 0 0 0-6 6v3",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  remove: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  save: "M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7",
  text: "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h5",
  check: "m7 12 3 3 7-7M21 12a9 9 0 1 1-9-9a9 9 0 0 1 9 9Z",
  grid: "M4 4h16v16H4zM12 4v16M4 12h16",
  frame: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  center: "M3 12h5m8 0h5M12 3v5m0 8v5M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0Z",
  move: "M3 12h18M12 3v18M6 9l-3 3 3 3M18 9l3 3-3 3M9 6l3-3 3 3M9 18l3 3 3-3",
  repeat: "M5 9V5h4m6 0h4v4m0 6v4h-4m-6 0H5v-4M9 12h6m-3-3v6",
  down: "m6 9 6 6 6-6",
  swap: "M3 8h17l-4-4m5 12H4l4 4",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  hidden: "M3 3l18 18M6 6q-3 2-4 6s4 7 10 7q3 0 5-2M10 5q7-1 12 7l-2 3",
  inspector: "m12 2 8 4v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6",
};
export function Icon({
  name,
  size = 17,
}: {
  name: keyof typeof strokes;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={strokes[name]} />
    </svg>
  );
}
