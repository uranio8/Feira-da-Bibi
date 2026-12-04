import React from "react";

export function BrandEmblem({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const dims =
    size === "sm"
      ? "w-10 h-10 rounded-xl"
      : size === "lg"
      ? "w-16 h-16 rounded-2xl"
      : "w-12 h-12 rounded-2xl";

  return (
    <div
      className={`${dims} bg-white border-2 border-brand-leaf/15 shadow-sm flex items-center justify-center shrink-0 relative overflow-hidden`}
      aria-label="Logo Feira da Bibi"
    >
      <div className="absolute -top-3 -left-3 w-8 h-8 rounded-full bg-brand-emerald/20" />
      <div className="absolute -bottom-3 -right-3 w-8 h-8 rounded-full bg-brand-red/15" />
      <svg
        viewBox="0 0 64 64"
        className="w-4/5 h-4/5 relative z-10"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Leaf inspired by official Feira da Bibi flyer */}
        <path
          d="M14 44C16 25 31 15 52 20C46 37 33 47 16 45Z"
          fill="#10491E"
        />
        <path
          d="M13 45C23 33 35 26 49 23"
          stroke="#FCFBF7"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle cx="46" cy="44" r="9" fill="#E31E38" />
        <path
          d="M46 33C46 30 48 28 51 28"
          stroke="#059649"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
