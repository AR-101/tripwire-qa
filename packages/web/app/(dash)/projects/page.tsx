import { redirect } from "next/navigation";

// Projects live on the home page; /projects is only here so the address bar never 404s.
export default function Page() {
  redirect("/");
}
