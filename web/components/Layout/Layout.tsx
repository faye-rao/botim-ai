import { AppShell, Box } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { Navbar } from "./Navbar";
import CollapseNavbarIcon from "/public/layout-left.svg";
import Image from "next/image";

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const [mobileOpened, { toggle: toggleMobile, close: closeMobile }] = useDisclosure(false);
  const [desktopOpened, { toggle: toggleDesktop }] = useDisclosure(true);

  return (
    <AppShell
      navbar={{
        width: { base: 260, sm: desktopOpened ? 260 : 60 },
        breakpoint: "sm",
        collapsed: { mobile: !mobileOpened },
      }}
      padding="md"
      style={{
        backgroundImage: "url('/background.png')",
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        backgroundAttachment: "fixed",
      }}
    >
      <AppShell.Navbar bg="transparent" style={{ borderInlineEnd: "none" }}>
        <Navbar desktopOpened={desktopOpened} onDesktopToggle={toggleDesktop} onMobileClose={closeMobile} />
      </AppShell.Navbar>

      <AppShell.Main>
        <Box hiddenFrom="sm" mb="md">
          <Image src={CollapseNavbarIcon} width={16} height={16} alt="Collapse navbar" onClick={toggleMobile} />
        </Box>
        <Box
          p="md"
          bg="white"
          style={{
            borderRadius: 16,
            border: "1px solid #E5E6EB",
            minHeight: "calc(100dvh - var(--app-shell-padding) * 2)",
          }}
        >
          {children}
        </Box>
      </AppShell.Main>
    </AppShell>
  );
}
