import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { readAlbum } from "../api";
import { AlbumPage } from "../screens/AlbumPage";
import { useBrowserLocale } from "../ui/locale";

export const Route = createFileRoute("/a/$id")({
  component: AlbumRoute,
});

function AlbumRoute() {
  useBrowserLocale();
  const { id } = Route.useParams();
  const navigate = useNavigate();
  return <AlbumPage id={id} load={readAlbum} onTop={() => void navigate({ to: "/" })} />;
}
