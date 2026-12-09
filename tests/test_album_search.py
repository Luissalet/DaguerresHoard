def test_album_search_matches_part_of_the_name_and_keeps_list_order(library):
    first = library.album("Álbum de muestra")["id"]
    second = library.album("Otro viaje")["id"]
    recent = library.album("Muestra reciente")["id"]

    assert [album["id"] for album in library.list_albums()] == [recent, second, first]
    assert [album["id"] for album in library.list_albums("  ALBUM  ")] == [first]
    assert [album["id"] for album in library.list_albums("muestra")] == [recent, first]
    assert library.list_albums("desconocido") == []
