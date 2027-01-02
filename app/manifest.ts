import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "accounting3000",
    short_name: "accounting3000",
    description: "Family personal finance tracker",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#080e19",
    theme_color: "#1e3352",
    icons: [
      {
        src: "/icon.png",
        sizes: "any",
        type: "image/png",
      },
    ],
  };
}
