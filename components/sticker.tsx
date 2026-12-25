// A group chat's sticker: its name on its own colour.
export default function Sticker({ name, color }: { name: string; color: string }) {
  return (
    <span
      className="inline-block max-w-full truncate rounded-[3px] px-1.5 py-0.5 text-[13px] font-semibold leading-tight text-slate-900"
      style={{ background: color }}
    >
      {name}
    </span>
  );
}
