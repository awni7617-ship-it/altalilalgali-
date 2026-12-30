"""Pull every country, region, city and town out of the live Overture divisions
file. Usage: world-places.py division.parquet outdir release"""
import duckdb, json, sys
src, out, release = sys.argv[1:4]
c = duckdb.connect()
c.sql(f"create view d as select *, (bbox.xmin+bbox.xmax)/2 lon, (bbox.ymin+bbox.ymax)/2 lat, names.primary n, names.common['en'] en from '{src}' where (perspectives is null)")
countries = c.sql("select country,n,en,lon,lat,population,norms.driving_side,cartography.min_zoom,subtype from d where subtype in ('country','dependency') order by population desc nulls last").fetchall()
regions = c.sql("select id,n,en,country,round(lon,3),round(lat,3),population,cartography.min_zoom from d where subtype='region'").fetchall()
places = c.sql("""
 select n,en,country,
   list_filter(hierarchies[1], lambda x: x.subtype='region')[1].division_id rid,
   round(lon,4),round(lat,4),coalesce(population,0) pop,class,cartography.min_zoom mz,
   coalesce(list_contains(list_transform(capital_of_divisions, lambda x: x.subtype),'country'),false) cap
 from d where subtype='locality' and n is not null and (class in ('city','town') or population>=1500)
 order by pop desc, class""").fetchall()
json.dump(dict(release=release,countries=countries,regions=regions,places=places), open(out+'/places.json','w'), ensure_ascii=False)
print(len(countries),len(regions),len(places)); print(countries[:3]); print(places[:3]); print(places[-3:])
