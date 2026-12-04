import Main from "@/components/login/Main";

export default async function Home({ searchParams }: {
  searchParams: Promise<{ locked?: string; invite?: string | string[] }>;
}) {
  const { locked, invite } = await searchParams;
  const invitation = typeof invite === "string" && invite.length <= 1024 ? invite : undefined;
  return <Main locked={locked === "1"} invitation={invitation} />;
}
