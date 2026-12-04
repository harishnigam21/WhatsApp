import Main from "@/components/login/Main";

export default async function Home({ searchParams }: {
  searchParams: Promise<{ locked?: string }>;
}) {
  const { locked } = await searchParams;
  return <Main locked={locked === "1"} />;
}
