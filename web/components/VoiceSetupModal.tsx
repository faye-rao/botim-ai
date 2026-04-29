import { useState } from "react";
import { Box, Button, Modal, Select, Stack, Text } from "@mantine/core";

// ── Hardcoded options (PRD: 先写死) ──────────────────────────────────────────

const STT_OPTIONS = [
  { value: "elevenlabs-scribe-v2-realtime", label: "ElevenLabs Scribe V2 (Realtime)" },
  { value: "elevenlabs-scribe-v2",          label: "ElevenLabs Scribe V2" },
  { value: "azure-stt",                     label: "Azure STT" },
];

const TTS_OPTIONS = [
  { value: "elevenlabs-v3",              label: "ElevenLabs V3 (audio tags)" },
  { value: "elevenlabs-flash-v2-5",      label: "ElevenLabs Flash v2.5" },
  { value: "elevenlabs-multilingual-v2", label: "ElevenLabs Multilingual v2" },
];

const VOICE_OPTIONS = [
  { value: "sia",    label: "Sia - Sweet & Smart Sales Professional" },
  { value: "brian",  label: "Brian - Calm British Male" },
  { value: "adam",   label: "Adam - Deep & Confident" },
  { value: "rachel", label: "Rachel - Warm Female" },
];

const DETECTOR_OPTIONS = [
  { value: "vad",          label: "VAD" },
  { value: "multilingual", label: "Multilingual" },
  { value: "smart-turn",   label: "Smart Turn" },
];

const LANGUAGE_OPTIONS = [
  { value: "auto", label: "Auto / none" },
  { value: "en",   label: "English" },
  { value: "ar",   label: "Arabic" },
  { value: "tr",   label: "Turkish" },
  { value: "zh",   label: "Chinese" },
];

// ── Component ────────────────────────────────────────────────────────────────

export interface VoiceSetupModalProps {
  opened: boolean;
  onClose: () => void;
  onStart: () => void;
}

function WaveIcon() {
  return (
    <svg width="40" height="40" viewBox="0 0 40 40" fill="none" aria-hidden>
      <rect x="6"  y="15" width="3.5" height="10" rx="1.75" fill="#1D2129" />
      <rect x="13" y="11" width="3.5" height="18" rx="1.75" fill="#1D2129" />
      <rect x="20" y="7"  width="3.5" height="26" rx="1.75" fill="#1D2129" />
      <rect x="27" y="13" width="3.5" height="14" rx="1.75" fill="#1D2129" />
    </svg>
  );
}

export default function VoiceSetupModal({ opened, onClose, onStart }: VoiceSetupModalProps) {
  const [stt,      setStt]      = useState(STT_OPTIONS[0].value);
  const [tts,      setTts]      = useState(TTS_OPTIONS[0].value);
  const [voice,    setVoice]    = useState(VOICE_OPTIONS[0].value);
  const [detector, setDetector] = useState(DETECTOR_OPTIONS[0].value);
  const [language, setLanguage] = useState(LANGUAGE_OPTIONS[0].value);

  const handleStart = () => {
    onStart();
    onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size={400}
      centered
      withCloseButton
      padding={28}
      radius="md"
    >
      <Stack gap={16} align="stretch">
        <Box style={{ display: "flex", justifyContent: "center" }}>
          <WaveIcon />
        </Box>

        <Text ta="center" fw={600} size="md" c="#1D2129">
          Chat live with your voice AI agent
        </Text>

        <Select
          label="STT"
          data={STT_OPTIONS}
          value={stt}
          onChange={(v) => v && setStt(v)}
          allowDeselect={false}
          radius="md"
        />
        <Select
          label="TTS"
          data={TTS_OPTIONS}
          value={tts}
          onChange={(v) => v && setTts(v)}
          allowDeselect={false}
          radius="md"
        />
        <Select
          label="Voice"
          data={VOICE_OPTIONS}
          value={voice}
          onChange={(v) => v && setVoice(v)}
          allowDeselect={false}
          radius="md"
        />
        <Select
          label="Turn detector"
          data={DETECTOR_OPTIONS}
          value={detector}
          onChange={(v) => v && setDetector(v)}
          allowDeselect={false}
          radius="md"
        />
        <Select
          label="Language"
          data={LANGUAGE_OPTIONS}
          value={language}
          onChange={(v) => v && setLanguage(v)}
          allowDeselect={false}
          radius="md"
        />

        <Button
          fullWidth
          radius="xl"
          size="md"
          style={{
            background: "#011EE6",
            color: "#fff",
            fontWeight: 600,
            letterSpacing: 2,
            marginTop: 8,
          }}
          onClick={handleStart}
        >
          START CALL
        </Button>

        <Text
          size="xs"
          c="#86909C"
          ta="center"
          style={{ textDecoration: "underline", cursor: "pointer" }}
        >
          Advanced Settings
        </Text>
      </Stack>
    </Modal>
  );
}
