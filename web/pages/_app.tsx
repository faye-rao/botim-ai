import "@mantine/core/styles.css";
import "@mantine/charts/styles.css";
import "@mantine/dates/styles.css";
import "../styles/globals.css";
import Head from "next/head";
import { MantineProvider } from "@mantine/core";
import { Inter } from "next/font/google";
import { theme } from "../theme";
import { Layout } from "../components/Layout/Layout";

const inter = Inter({ subsets: ["latin"] });

export default function App({ Component, pageProps }: any) {
  return (
    <div className={inter.className}>
      <MantineProvider theme={theme}>
        <Head>
          <title>Botim AI - Multi Agent Framework</title>
          <meta name="viewport" content="minimum-scale=1, initial-scale=1, width=device-width, user-scalable=no" />
          <link rel="shortcut icon" href="/favicon.svg" />
        </Head>
        <Layout>
          <Component {...pageProps} />
        </Layout>
      </MantineProvider>
    </div>
  );
}
