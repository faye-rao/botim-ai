import { createTheme, NavLink, rem } from "@mantine/core";

export const theme = createTheme({
  fontFamily: "Inter, sans-serif",
  components: {
    NavLink: NavLink.extend({
      // classNames adds stable CSS class names for global stylesheet targeting
      classNames: {
        root: "botim-nav-root",
        label: "botim-nav-label",
      },
      // vars overrides Mantine's CSS variables (the only reliable way in Mantine 9)
      vars: (_theme, props) => {
        if (props.active) {
          return {
            root: { "--nl-bg": "#1C1C1C", "--nl-hover": "#1C1C1C" },
            children: {},
          };
        }
        return { root: {}, children: {} };
      },
      styles: {
        label: {
          fontSize: rem(14),
          lineHeight: "22px",
        },
      },
    }),
  },
});
