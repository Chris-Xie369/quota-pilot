import { ImageResponse } from "next/og";

export function generateImageMetadata() {
  return [
    {
      id: "192",
      size: { width: 192, height: 192 },
      contentType: "image/png",
    },
    {
      id: "512",
      size: { width: 512, height: 512 },
      contentType: "image/png",
    },
  ];
}

export default async function Icon({
  id,
}: {
  id: Promise<string> | string;
}) {
  const resolvedId = await id;
  const px = resolvedId === "512" ? 512 : 192;
  const radius = Math.round(px * 0.22);
  const svgSize = Math.round(px * 0.62);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: `${radius}px`,
          background: "linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)",
        }}
      >
        <svg
          width={svgSize}
          height={svgSize}
          viewBox="0 0 24 24"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <polygon
            points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"
            fill="#ffffff"
            stroke="#ffffff"
          />
        </svg>
      </div>
    ),
    {
      width: px,
      height: px,
    },
  );
}
