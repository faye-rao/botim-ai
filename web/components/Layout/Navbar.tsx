import { Box, Group, NavLink, Stack, Text, Tooltip, UnstyledButton } from "@mantine/core";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/router";
import { ROUTES } from "./nav-items";
import TerminalSquareIcon from "/public/terminal-square.svg";
import SettingsIcon from "/public/settings-02.svg";
import BarChartIcon from "/public/bar-chart-10.svg";
import PresentationChartIcon from "/public/presentation-chart-01.svg";
import FileSearchIcon from "/public/file-search-02.svg";
import BotimLogo from "/public/botim-logo.svg";
import CollapseNavbarIcon from "/public/layout-left.svg";

interface NavbarProps {
  desktopOpened: boolean;
  onDesktopToggle: () => void;
  onMobileClose: () => void;
}

function NavItems({ onClose }: { onClose: () => void }) {
  const { pathname } = useRouter();
  const active = (href: string) => pathname === href || pathname.startsWith(href + "/");

  return (
    <>
      <NavLink
        label="Playground"
        childrenOffset={28}
        leftSection={<Image src={TerminalSquareIcon} alt="Playground" width={16} height={16} />}
        active={pathname.startsWith("/playground") || pathname.startsWith("/scenarios") || pathname.startsWith("/batches")}
        defaultOpened
      >
        <NavLink
          component={Link}
          href={ROUTES.playground}
          label="Single Run"
          onClick={onClose}
          active={active(ROUTES.playground)}
        />
        <NavLink
          component={Link}
          href={ROUTES.scenarios}
          label="Scenarios"
          onClick={onClose}
          active={active(ROUTES.scenarios)}
        />
        <NavLink
          component={Link}
          href={ROUTES.batches}
          label="Batch Runs"
          onClick={onClose}
          active={active(ROUTES.batches)}
        />
      </NavLink>
      <NavLink
        component={Link}
        href={ROUTES.sessions}
        label="Sessions"
        onClick={onClose}
        leftSection={<Image src={FileSearchIcon} alt="Sessions" width={16} height={16} />}
        active={active(ROUTES.sessions)}
      />
      <NavLink
        component={Link}
        href={ROUTES.tools}
        label="Tools"
        onClick={onClose}
        leftSection={<Image src={SettingsIcon} alt="Tools" width={16} height={16} />}
        active={active(ROUTES.tools)}
      />
      <NavLink
        label="Analytics"
        childrenOffset={28}
        leftSection={<Image src={BarChartIcon} alt="Analytics" width={16} height={16} />}
        active={pathname.startsWith("/analytics")}
        defaultOpened
      >
        <NavLink
          component={Link}
          href={ROUTES.analytics.dashboard}
          label="Dashboard"
          onClick={onClose}
          active={active(ROUTES.analytics.dashboard)}
        />
        <NavLink
          component={Link}
          href={ROUTES.analytics.sessions}
          label="Sessions"
          onClick={onClose}
          active={active(ROUTES.analytics.sessions)}
        />
        <NavLink
          component={Link}
          href={ROUTES.analytics.traces}
          label="Traces"
          onClick={onClose}
          active={active(ROUTES.analytics.traces)}
        />
      </NavLink>
      <NavLink
        component={Link}
        href={ROUTES.evaluation}
        label="Evaluation"
        onClick={onClose}
        leftSection={<Image src={PresentationChartIcon} alt="Evaluation" width={16} height={16} />}
        active={active(ROUTES.evaluation)}
      />
      <NavLink
        component={Link}
        href={ROUTES.traces}
        label="Traces"
        onClick={onClose}
        leftSection={<Image src={FileSearchIcon} alt="Traces" width={16} height={16} />}
        active={active(ROUTES.traces)}
      />
      <NavLink
        label="Guardrail Review"
        childrenOffset={28}
        leftSection={<Image src={FileSearchIcon} alt="Guardrail Review" width={16} height={16} />}
        active={pathname.startsWith("/rules") || pathname.startsWith("/alerts")}
        defaultOpened
      >
        <NavLink
          component={Link}
          href={ROUTES.guardrail.rules}
          label="Rules"
          onClick={onClose}
          active={active(ROUTES.guardrail.rules)}
        />
        <NavLink
          component={Link}
          href={ROUTES.guardrail.alerts}
          label="Alerts"
          onClick={onClose}
          active={active(ROUTES.guardrail.alerts)}
        />
      </NavLink>
    </>
  );
}

export function Navbar({ desktopOpened, onDesktopToggle, onMobileClose }: NavbarProps) {
  return (
    <Box h="100%">
      {/* Mobile: always full nav, AppShell controls visibility */}
      <Stack hiddenFrom="sm" p="md" gap="xs">
        <Group gap={12} mb="xs">
          <Image src={BotimLogo} width={40} height={40} alt="Botim Logo" />
          <Text c="white" fw={600}>
            Botim Al AOP
          </Text>
        </Group>
        <NavItems onClose={onMobileClose} />
      </Stack>

      {/* Desktop expanded */}
      {desktopOpened && (
        <Stack visibleFrom="sm" p="md" gap="xs">
          <Group justify="space-between" mb="xs">
            <Group gap={12}>
              <Image src={BotimLogo} width={40} height={40} alt="Botim Logo" />
              <Text c="white" fw={600}>
                Botim Al AOP
              </Text>
            </Group>
            <UnstyledButton onClick={onDesktopToggle}>
              <Image src={CollapseNavbarIcon} width={16} height={16} alt="Collapse navbar" />
            </UnstyledButton>
          </Group>
          <NavItems onClose={() => {}} />
        </Stack>
      )}

      {/* Desktop collapsed: icon-only */}
      {!desktopOpened && (
        <Stack visibleFrom="sm" align="center" gap="lg" p="xs" pt="md">
          <Tooltip label="Expand" position="right" withArrow>
            <UnstyledButton onClick={onDesktopToggle}>
              <Image src={CollapseNavbarIcon} width={16} height={16} alt="Expand navbar" />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Playground" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.playground} onClick={onDesktopToggle}>
              <Image src={TerminalSquareIcon} alt="Playground" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Sessions" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.sessions} onClick={onDesktopToggle}>
              <Image src={FileSearchIcon} alt="Sessions" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Tools" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.tools} onClick={onDesktopToggle}>
              <Image src={SettingsIcon} alt="Tools" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Analytics" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.analytics.dashboard} onClick={onDesktopToggle}>
              <Image src={BarChartIcon} alt="Analytics" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Evaluation" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.evaluation} onClick={onDesktopToggle}>
              <Image src={PresentationChartIcon} alt="Evaluation" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Traces" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.traces} onClick={onDesktopToggle}>
              <Image src={FileSearchIcon} alt="Traces" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
          <Tooltip label="Guardrail Review" position="right" withArrow>
            <UnstyledButton component={Link} href={ROUTES.guardrail.rules} onClick={onDesktopToggle}>
              <Image src={FileSearchIcon} alt="Guardrail Review" width={20} height={20} />
            </UnstyledButton>
          </Tooltip>
        </Stack>
      )}
    </Box>
  );
}
