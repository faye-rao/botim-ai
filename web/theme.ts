import { createTheme, NavLink, rem } from "@mantine/core";

export const theme = createTheme({
  fontFamily: "Inter, sans-serif",
  components: {
    NavLink: NavLink.extend({
      styles: {
        label: {
          color: "#C9CDD4",
          fontSize: rem(14),
          fontWeight: 400,
          lineHeight: "22px",
          letterSpacing: "0%",
        },
      },
    }),
  },
});
