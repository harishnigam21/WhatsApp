import { serverFetch } from "@/utils/serverApi";
import "../globals.css";
import { User } from "@/redux/slices/UserSlice";
import MainLayoutData from "@/components/main/MainLayoutData";
import MainLayout from "@/components/main/MainLayout";
import ScreenSize from "@/components/ScreenSize";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const responseUser = await serverFetch(`api/users`, "GET");
  if (responseUser.status >= 500) {
    return <main className="p-6 text-txpri">
      <h1 className="text-xl font-semibold">Chat is temporarily unavailable</h1>
      <a className="mt-3 inline-block underline" href="/">Try again</a>
    </main>;
  }
  const dataUser = responseUser.data as { user: User };
  return (
    <article className="flex grow flex-col text-txpri bg-bgpri">
      <ScreenSize />
      <MainLayoutData
        dataUser={dataUser?.user || null}
      />
      <MainLayout children={children}></MainLayout>
    </article>
  );
}
