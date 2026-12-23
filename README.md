# City open data

Open data about cities, collected on a schedule:

- `data/places`, `data/restaurants`, `data/hotels`: names and positions from
  [OpenStreetMap](https://www.openstreetmap.org/copyright). © OpenStreetMap
  contributors, available under the
  [Open Database Licence](https://opendatacommons.org/licenses/odbl/).
- `data/nature`: landscape photo candidates from
  [Wikimedia Commons](https://commons.wikimedia.org), each with its author and
  licence (`c`). Every photo stays under its own licence.
- `cities.json`: the cities and their centres.

`node osm.mjs places|restaurants|hotels` and `node nature.mjs collect` refresh
the files; the workflows run them.
