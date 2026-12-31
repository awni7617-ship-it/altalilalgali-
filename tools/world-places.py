"""Pull every country, region, city, town and well-known district out of the live
Overture divisions file, with every name people use for them.
Usage: world-places.py division.parquet area_bbox.parquet airports.shp outdir release"""
import duckdb, json, sys, shapefile
src, areas, air, out, release = sys.argv[1:6]
c = duckdb.connect()
c.sql(f"create view d as select *, (bbox.xmin+bbox.xmax)/2 lon, (bbox.ymin+bbox.ymax)/2 lat, names.primary n, names.common['en'] en from '{src}' where (perspectives is null)")
c.sql(f"create table a as select division_id, any_value(bbox) bb from '{areas}' where is_land group by 1")
countries = c.sql("select country,n,en,lon,lat,population,norms.driving_side,cartography.min_zoom,subtype from d where subtype in ('country','dependency') order by population desc nulls last").fetchall()
regions = c.sql("select id,n,en,country,round(lon,3),round(lat,3),population,cartography.min_zoom,region from d where subtype='region'").fetchall()
# other names: English, Arabic and unlabelled ones for every place, every language for big cities
other = """list_distinct(list_concat(
  [names.common['ar']], [names.common['en']],
  case when coalesce(population,0)>=150000 then map_values(names.common) else [] end,
  list_transform(list_filter(coalesce(names.rules,[]), lambda r: r.language is null or r.language in ('en','ar','ar-Latn') or coalesce(population,0)>=150000), lambda r: r.value)))"""
places = c.sql(f"""
 select n,en,country,
   list_filter(hierarchies[1], lambda x: x.subtype='region')[1].division_id rid,
   round(lon,4),round(lat,4),coalesce(population,0) pop,class,cartography.min_zoom mz,
   coalesce(list_contains(list_transform(capital_of_divisions, lambda x: x.subtype),'country'),false) cap,
   {other} alts, case when population>=20000 then [a.bb.xmin,a.bb.ymin,a.bb.xmax,a.bb.ymax] end bb
 from d left join a on a.division_id=d.id where subtype='locality' and n is not null and (class in ('city','town') or population>=1500)
 order by pop desc, class""").fetchall()
hoods = c.sql(f"""
 with h as (select *, list_filter(hierarchies[1], lambda x: x.subtype='locality')[1] city from d where subtype in ('macrohood','neighborhood') and n is not null and wikidata is not null)
 select h.n,h.en,h.country,list_filter(h.hierarchies[1], lambda x: x.subtype='region')[1].division_id rid,round(h.lon,4),round(h.lat,4),
   coalesce(h.population,0) pop, coalesce(p.names.common['en'],h.city.name) city, {other.replace('names.','h.names.').replace('population','h.population')} alts
 from h left join d p on p.id=h.city.division_id order by coalesce(p.population,0) desc""").fetchall()
airports = [(r['name'], r['name_en'], r['iata_code'], round(s.points[0][0],4), round(s.points[0][1],4), r['scalerank'], r['name_ar']) for r, s in ((x.record.as_dict(), x.shape) for x in shapefile.Reader(air, encoding='utf-8').iterShapeRecords()) if r['iata_code']]
json.dump(dict(release=release,countries=countries,regions=regions,places=places,hoods=hoods,airports=airports), open(out+'/places.json','w'), ensure_ascii=False)
print(len(countries),len(regions),len(places),len(hoods),len(airports))
