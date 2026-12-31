// What kind of place something is, and the words people type for each kind.
import { fold, groupOf } from './geo.js';

// ------------------------------------------------------------- real hospitals
// The live map calls a great many things a hospital: beauty clinics, vets, television repair shops, trade unions.
// For someone who needs one that is dangerous, so a hospital must call itself one, and be for people.
const CALLED = new RegExp([
  'hospi(?!tality|ce)', 'h[oô]pita', 'ospedal', '\\bospital', 'ospidéal', 'ysbyty', 'sptar', 'hastane', 'x[əe]st[əe]xana', 'nexwe[sş]xane', 'shifoxona', 'kasalxona',
  'krankenhaus', 'krankenhäuser', 'klinikum', 'universitätsklinik', 'spital\\b', 'spitalul', '\\bspitali\\b', 'ziekenhuis', 'sjukhus', 'sygehus', 'sykehus', 'sairaala', 'haigla', 'slimn[iī]c', 'ligonin', 'sjúkrahús',
  'k[oó]rh[aá]z', 'nemocnic', 'szpital', 'boln[iî][cč]', 'больниц', 'госпитал', 'лікарн', 'шпитал', 'болниц', 'бальніц', 'аурухана', 'эмнэлэг', 'νοσοκομ', 'בית.?חולים', 'מרכז רפואי',
  'مستشف', 'مشفى', 'المدينة الطبية', 'مدينة .{2,24} الطبية', 'بیمارستان', 'ہسپتال', 'اسپتال', 'ہاسپٹل', 'روغتون', 'نەخۆشخانە', 'isbitaal', 'ሆስፒታል', 'საავადმყოფო', 'ჰოსპიტალ', 'հիվանդանոց',
  'अस्पताल', 'रुग्णालय', 'हॉस्पिटल', 'हस्पिटल', 'হাসপাতাল', 'હોસ્પિટલ', 'ਹਸਪਤਾਲ', 'மருத்துவமனை', 'ఆసుపత్రి', 'హాస్పిటల్', 'ಆಸ್ಪತ್ರೆ', 'ആശുപത്രി', 'ഹോസ്പിറ്റൽ', 'රෝහල',
  'rumah sakit', '\\brs(ud|up|ia|u|ab|al|jd)\\b', '^rs\\b', 'b[eệ]nh vi[eệ]n', 'โรงพยาบาล', 'មន្ទីរពេទ្យ', 'ໂຮງໝໍ', 'ໂຮງຫມໍ', 'ဆေးရုံ', '병원', '医院', '醫院', '病院', '医療センター', '醫學中心',
  'infirmary', 'medical city', '(regional|university|general|memorial|national|veterans|army|naval|county|district|\\bva) (health )?medical cent',
  'emergency (room|department|cent|medicine)', 'department of emergency', 'accident (and|&) emergency', 'urgencias', 'urgences', 'notaufnahme', 'pronto soccorso', 'طوارئ'].join('|'), 'i');
const NOT = new RegExp([ // for animals or teeth
  'veterin', '\\bvets?\\b', 'animal', 'zwierz', '\\bpets?\\b', 'equine', '\\bhorse', 'tierklinik', 'tierspital', 'tierärzt', 'kleintier', 'mascota', 'hayvan', 'hewan', 'haiwan', 'thú y', 'สัตว์', '동물', '動物', '动物', '宠物', '寵物', 'ветерин', 'بيطر', 'دامپزشک', 'κτηνιατρ', 'וטרינר',
  'dental', 'dentist', 'dentaire', 'odonto', 'stomatolog', 'стоматолог', 'zahn', '\\bdiş\\b', 'ağız ve diş', 'răng', 'ทันต', '\\bgigi\\b', '歯科', '牙科', '牙医', '牙醫', '口腔', '치과', 'أسنان', 'اسنان', 'دندان', 'οδοντ',
  // for things that are broken
  'شاشات', 'جوال', 'هواتف', 'الكترون', 'إلكترون', 'السيارات', 'mobile hospital', '(cell ?)?phones? (hospital|repair)', '\\bcomputers?\\b', 'laptop', 'gadget', 'electronic', 'entertainment', '\\bdolls?\\b', '\\bshoes?\\b', 'guitar', '\\bcars?\\b', '\\bauto\\b', 'máy tính', 'điện thoại', '\\btoys?\\b', '\\btv\\b', 'watch(es)? hospital', 'plant hospital', '\\bsrca\\b', 'ambulance (station|service|cent)', 'plumb', 'locksmith', 'towing', 'roadside',
  // offices, shops and rooms that only have the word in their name
  '(employees|workers|credit|trade|staff) union', 'friends of', '(foundation|charity|council|association|federation|project|trust office)$', 'hospital (council|charit|foundation|association|supplies|equipment|furniture|technolog|management|consult)', 'for hospitals', 'suppl(y|ies|ier|iers)\\b', 'equipment', 'installation', 'consultan', 'staffing', 'recruit', 'insurance', 'billing', 'laundry', 'cater(ing|er)', 'uniform',
  'nursing (school|college|home)', '(school|college|faculty|institute) of nursing', 'training (cent|course|school|institut)', 'مركز تدريب', 'residen(ce|cy)\\b', 'apartments?\\b', 'housing', 'hotel\\b(?![ -]dieu)', 'guest ?house', 'parking', 'car park', 'gift shop', 'cafeteria', '\\bcaf[eé]\\b', 'canteen', 'lobby', 'mock ?up', 'bookshop', 'library', '(chapel|church)$', 'bus stop', 'pharmac', 'farmac', 'صيدلي', 'eczane', 'apotek', 'аптек', '薬局', '약국', 'blood bank', 'banco de sangre',
  // one ward or office of a hospital, listed by itself
  '\\bwards?\\b', '\\bdept\\b', 'department of (?!emergency)', '\\bfloor\\b', '\\bunit\\b', 'servi(ce|ço|cio) de ', 'unidad de ', 'abteilung', 'outpatient', 'laborator', 'radiolog', 'physiotherap', 'dialys', 'maladies rares', 'cardiology cent', '\\bprogramm?e?\\b', '\\bstudy\\b', 'novobanco', '\\batm\\b',
  '\\(fmr\\)', '\\bformer\\b', '^old .*hospital$', 'antiguo hospital', 'ancien(ne)? h[oô]pital', 'ex[- ]ospedale', 'ehemalig', 'abandoned', 'historic', 'pre-war', '\\bruins?\\b', 'muse(um|o)\\b', 'musée', 'haunted', 'visa medical', 'covid.{0,12}(test|vaccin)', 'field hospital', 'hospital de campa(nh|ñ)a', 'home visits'].join('|'), 'i');
const japan = at => at && at[1] < 46 && at[1] > 24 && (at[0] > 129.4 || (at[0] > 122.9 && at[1] < 30)) && at[0] < 146;
export function isHospital(n, en = '', at) {
  if (!CALLED.test(n) && !CALLED.test(en || '') || NOT.test(n) || (en && NOT.test(en))) return false;
  return !(japan(at) && /医院/.test(n) && !/病院|センター/.test(n)); // in Japan that word means a doctor's practice
}
// Pharmacies have the same trouble: a doughnut shop is not one. They say so in their name, or belong to a chain everyone knows.
const PHARMACY = new RegExp(['pharm', 'farm[aáà]', 'f[aá]rma', 'drog', 'drug', 'apot[eh]', 'aptiek', 'apteek', 'apteka', 'аптек', 'аптеч', 'фарм', 'лекар', 'лекоп', 'eczane', 'صيدل', 'دواء', 'ادوي', 'أدوي', 'داروخانه', 'فارم', 'φαρμ', 'בית מרקחת', 'פארם', '薬', '藥', '药', 'ドラッグ', 'くすり', 'クスリ', '약국', 'ยา', 'thuốc', 'दवा', 'मेडिकल', 'औषध', 'फार्म', 'ঔষধ', 'ফার্ম', 'medic(al|als|o|os|ine|ines|ina|inas|amente)?\\b(?! (cent|clinic|group|lab|equip))', 'chemist', 'vaisti', 'gyógyszer', 'patika', 'lyfja', 'lékárn', 'lek[aá]re[nň]', 'ljekarn', 'lekarn', 'barnatore', 'dorixona', 'obat', 'aushadhi', 'botica',
  'walgreen', '\\bcvs\\b', 'rite aid', 'duane reade', 'walmart', 'kroger', 'publix', 'safeway', 'albertsons', 'winn-dixie', 'costco', 'sam.s club', 'hy-vee', 'h-e-b', 'meijer', 'harris teeter', 'giant eagle', 'stop & shop', 'shopko', 'longs', 'watsons?\\b', '屈臣氏', 'วัตสัน', 'mannings', '萬寧', 'guardian', 'cosmed', '康是美', 'rossmann', 'kruidvat', 'trekpleister', '\\betos\\b', '\\bdm\\b', 'müller', 'budni', 'bipa', 'matas', 'dr\\.? ?max', 'benu\\b', 'dbam o zdrowie', '\\bdoz\\b', 'pilulka', 'boots\\b', 'superdrug', 'day lewis', 'semi[- ]?chem', 'medplus', 'pague menos', '\\braia\\b', 'cruz verde', 'salcobrand', 'similares', 'guadalajara', 'benavides', 'del ahorro', 'fybeca', 'rexall', 'shoppers', 'jean coutu', 'uniprix', 'proxim\\b', 'familiprix', 'brunet', '^i\\.?d\\.?a\\b', 'terrywhite', 'priceline', 'clicks\\b', 'medirite', 'マツモトキヨシ', 'matsumoto kiyoshi', 'ウエルシア', 'welcia', 'ココカラファイン', 'コスモス', 'クリエイト', 'コクミン', 'トモズ', 'tomod', 'アインズ', 'スギ', 'サンドラッグ', 'ツルハ', 'горздрав', 'ригла', 'планета здоровья', 'озерки', 'невис', 'столички', 'здоров', 'живика', 'вита', 'радуга', 'catena', 'sensiblu', 'medi-?market', 'centre ?sant', 'النهدي', 'nahdi', 'dawaa', 'wells\\b', 'health ?mart', 'unichem', 'sun store', 'coop vitality'].join('|'), 'i');
// And so do police and fire stations: passport offices, shops for extinguishers, unions, village halls
const POLICE = new RegExp(['pol[ií][cszt]', 'pulis', 'poilís', 'garda (station|s[ií]och)', 'heddlu', 'gendarm', 'jandarma', 'żandarm', 'carabini', 'guardia', 'guarda', '\\bgnr\\b', 'sheriff', 'constab', 'trooper', '(highway|state|border) patrol', 'law enforcement', 'public safety', 'seguridad (p[uú]blica|ciudadana)', 'seguran[cç]a p[uú]blica', '\\bsaps\\b', '\\brcmp\\b', 's[uû]ret[eé]', 'comis+ar', 'comis+aría', 'delegacia', 'tenencia', 'carabineros', '\\bpdi\\b', 'batalh[aã]o', '\\bbpm\\b', '\\bprf\\b', '\\bcai\\b', 'precinct', 'questura', 'rend[oő]r', 'milici', 'l[oö]gregl', 'kriminalp', 'karakol', 'emniyet', 'asayiş', 'komisariat', 'komenda', 'polres', 'polsek', 'polda', 'polri', 'sat ?lantas', 'công an', 'cảnh sát', '\\b[a-z]{2,4}pd\\b',
  'полиц', 'поліц', 'милиц', 'міліц', 'цагдаа', '\\bг?увд', '\\bовд', 'омвд', '\\bмвд', 'гибдд', '\\bдпс', 'αστυνομ', 'משטר', 'שיטור', 'شرط', 'مخفر', 'الدرك', 'دوريات', 'مرور', 'الأمن', 'الامن', 'أمن', 'پلیس', 'پولیس', 'کلانتری', 'تھانہ', 'पुलिस', 'थाना', 'पोलीस', 'পুলিশ', 'থানা', 'પોલીસ', 'ਪੁਲਿਸ', 'காவல்', 'పోలీస్', 'ಪೊಲೀಸ್', 'പോലീസ്', 'පොලිස්', '\\bthana\\b', 'kotwali', 'ตำรวจ', 'ตํารวจ', 'สภ\\.', 'สภอ', 'สน\\.', 'โรงพัก', 'ប៉ូលីស', 'ຕຳຫຼວດ', '警察', '警署', '公安', '派出所', '交番', '駐在所', '分駐所', '경찰', '파출소', '지구대', '치안센터', 'ոստիկան', 'პოლიცი', 'ፖሊስ'].join('|'), 'i');
const FIRES = new RegExp(['\\bfire\\b', 'firefight', '\\bfiremen', 'fire(house|hall)', 'feuer', 'l[oö]sch(zug|gruppe|einheit)', '\\bffw?\\b', 'gerätehaus', 'pompier', 'sapeur', '\\bsdis\\b', 'de secours', 'service d.incendie', 'bombe(ir|r)os?', 'bombers', 'vigili del', '\\bvv\\.?f\\b', 'brandwe', 'brandv', 'brandst', 'brann(stasjon|vesen|- og)', 'redning', 'r[aä]ddning', 'pelastus', 'palokun', 'paloasem', '\\bvpk\\b', '\\bfbk\\b', 'slökkvi', 'пожар', 'пожеж', '\\bмчс', '\\bпч\\b', 'straż', 'straz po', '\\bosp\\b', 'hasič', '\\bj?sdh\\b', '\\bpgd\\b', '\\bdvd\\b', 'gasil', 'vatrogas', 'ватрогас', 'zjarrfik', 't[uű]zolt', 'katasztrófav', 'itfaiye', 'i̇tfai', 'πυροσβ', 'מכבי אש', 'כבאות', 'כיבוי', 'دفاع.?المدن', 'دفاع مدن', '[إا]طفا', 'مطاف', 'مطافئ', '(حماية|وقاية) المدنية', '[آا]تش.?نشان', 'अग्नि', 'दमकल', 'ফায়ার', 'ดับเพลิง', 'บรรเทาสาธารณภัย', 'pemadam', 'damkar', 'balai bomba', '\\bbfp\\b', 'cứu h[oỏ]', 'pccc', 'chữa cháy', '消防', '소방', '119안전', 'սոված|հրշեջ', 'სახანძრო', 'ugunsdz', 'pääste(kom|j|am)', 'gaisrin', 'priešgais', '\\bv?fd\\b', '\\b[a-z]{2,3}fd\\b', '\\b(rfs|rfb|cfa|cfs)\\b', 'civil defen[cs]e'].join('|'), 'i');
const DESKS = new RegExp(['passport', 'جواز', 'extint', 'extinct', 'extinguish', 'sprinkler', 'fire ?(place|wood|works|side|stone)', 'alarm', 'equipment', 'suppl(y|ies)', 'restoration', 'damage', 'museum', 'museo', 'associa', '\\bunion\\b', 'credit', 'federation', 'foundation', 'academ', 'training', '\\bschool', 'uniform', '\\bclub', 'canteen', 'housing', 'residential', 'athletic', 'pension', 'insurance', 'driving', 'licen[cs]e', '\\bsim\\b', 'satpas', 'fire (protection|safety|solutions|systems|security|consult|engineering)(?! (district|dist|authority|service))'].join('|'), 'i');
const isPolice = t => POLICE.test(t) && !DESKS.test(t), isFire = t => FIRES.test(t) && !DESKS.test(t);
// The group a place belongs to. cat: the map's own category, all levels or only the last
const ANIMALS = /animal|\bpet\b|_pet_|veterin/, OFFICES = /b2b|equipment and supplies|equipment_and_supplies|vehicle_service|roadside|prison|detention|pharmacy.school/;
export function realGroup(g, n, en, cat = '', at) {
  if (g === 'fuel' && (/ev.charging/.test(cat) || /charging station|charge ?point|supercharger|\bev charg|شحن سيارات/i.test(n))) return 'charging';
  if (g !== 'hospital' && g !== 'police' && g !== 'pharmacy') return g; if (ANIMALS.test(cat) || OFFICES.test(cat)) return 'other';
  if (g === 'pharmacy') return PHARMACY.test(n) || (en && PHARMACY.test(en)) ? g : 'other'; if (g === 'police') { const t = en ? n + ' / ' + en : n; return (/fire/i.test(cat) ? isFire(t) : /police/i.test(cat) ? isPolice(t) : isPolice(t) || isFire(t)) ? g : 'other'; } return /ambulance/.test(cat) || !isHospital(n, en, at) ? 'clinic' : g;
}
export const kindOf = (cat, n, en, at) => realGroup(groupOf(cat), n, en, cat, at);

// ------------------------------------------------------ words for each group
// [in English, in other languages]
const WORDS = {
  hospital: ['hospital,hospitals,emergency,emergency room,a&e,a and e,accident and emergency,ambulance,urgent care',
    'مستشفى,مستشفيات,طوارئ,اسعاف,hopital,hopitaux,urgences,hospitales,hospitais,urgencias,krankenhaus,krankenhauser,notaufnahme,spital,ospedale,ospedali,pronto soccorso,ziekenhuis,sjukhus,sykehus,sygehus,sairaala,szpital,nemocnice,korhaz,bolnica,больница,лікарня,болница,hastane,hastanesi,rumah sakit,bệnh viện,benh vien,โรงพยาบาล,医院,醫院,病院,병원,अस्पताल,হাসপাতাল,ہسپتال,بیمارستان,νοσοκομείο,בית חולים'],
  clinic: ['clinic,clinics,doctor,doctors,gp,physician,medical center,medical centre,health center,health centre,walk in clinic',
    'عيادة,عيادات,دكتور,طبيب,مركز طبي,مستوصف,clinique,medecin,docteur,clinica,clinicas,medico,arzt,praxis,klinik,ambulatorio,klinika,клиника,поликлиника,врач,klinigi,puskesmas,phòng khám,คลินิก,诊所,診所,診療所,의원,क्लिनिक'],
  pharmacy: ['pharmacy,pharmacies,chemist,chemists,drugstore,drug store,drugstores,medicine,medicines',
    'صيدلية,صيدليات,دواء,ادوية,pharmacie,pharmacies de garde,farmacia,farmacias,apotheke,apotheken,apotheek,apotek,apoteka,apteka,аптека,eczane,nhà thuốc,ร้านขายยา,药店,药房,藥局,薬局,약국,داروخانه,φαρμακείο,בית מרקחת'],
  police: ['police,police station,police stations,policeman,cops,sheriff,fire station,fire department,fire brigade,firefighters,firemen',
    'شرطة,مركز شرطة,الدفاع المدني,مطافي,commissariat,gendarmerie,pompiers,policia,comisaria,bomberos,polizei,feuerwehr,polizia,carabinieri,questura,vigili del fuoco,bombeiros,delegacia,politie,brandweer,policja,полиция,поліція,polis,karakol,itfaiye,polisi,kantor polisi,công an,ตำรวจ,สถานีตำรวจ,警察,警察局,派出所,경찰서,पुलिस,پولیس'],
  water: ['water,drinking water,tap water,water tap,water fountain,drinking fountain,fountain',
    'ماء,مياه,ماء شرب,سبيل,eau,eau potable,fontaine,agua,agua potable,fuente,wasser,trinkwasser,trinkbrunnen,acqua,acqua potabile,fontanella,вода,питьевая вода,içme suyu,çeşme,air minum,nước uống,น้ำดื่ม,饮水,饮水机,飲水,飲水機,給水,식수,पानी,پانی'],
  toilets: ['toilet,toilets,public toilet,public toilets,restroom,restrooms,bathroom,bathrooms,washroom,washrooms,wc,loo,lavatory',
    'حمام,حمامات,دورة مياه,دورات مياه,مرحاض,toilettes,baño,baños,aseos,servicios,toilette,toiletten,klo,bagno,bagni,banheiro,banheiros,туалет,туалеты,tuvalet,toilet umum,nhà vệ sinh,ห้องน้ำ,สุขา,厕所,洗手间,卫生间,廁所,洗手間,トイレ,お手洗い,화장실,शौचालय'],
  fuel: ['fuel,gas,petrol,gasoline,diesel,gas station,gas stations,petrol station,petrol stations,petrol pump,petrol pumps,fuel station,fuel stations,filling station,service station',
    'بنزين,محطة بنزين,محطة وقود,محطات وقود,وقود,essence,station service,station essence,carburant,gasolina,gasolinera,gasolineras,posto de gasolina,tankstelle,tankstellen,benzin,tanken,benzina,distributore,benzinaio,tankstation,bensin,bensinstation,заправка,заправки,азс,бензин,benzinlik,akaryakıt,spbu,pom bensin,cây xăng,trạm xăng,ปั๊มน้ำมัน,加油站,ガソリンスタンド,주유소,पेट्रोल,पेट्रोल पंप,پٹرول پمپ,پمپ بنزین'],
  charging: ['charging,ev charging,ev charger,ev chargers,charger,chargers,charging station,charging stations,car charger,electric car charging',
    'شاحن سيارات,شحن سيارات,محطة شحن,borne de recharge,borne recharge,ladestation,ladesäule,punto de recarga,cargador,colonnina,зарядка,şarj istasyonu,充电站,充電站,充電スタンド,충전소'],
  grocery: ['grocery,groceries,grocery store,grocery stores,supermarket,supermarkets,super market,hypermarket,minimarket,mini market,convenience store,convenience stores,corner shop,corner store,shop,store,market',
    'بقالة,بقالات,سوبرماركت,سوبر ماركت,هايبر ماركت,تموينات,supermarche,epicerie,supermercado,supermercados,supermarkt,lebensmittel,supermercato,alimentari,mercearia,супермаркет,продукты,магазин,süpermarket,bakkal,toko kelontong,siêu thị,ซูเปอร์มาร์เก็ต,ร้านสะดวกซื้อ,超市,便利店,便利商店,スーパー,コンビニ,편의점,마트,किराना'],
  food: ['food,restaurant,restaurants,place to eat,places to eat,somewhere to eat,eat,dinner,lunch,breakfast,fast food,takeaway,takeout,take away',
    'مطعم,مطاعم,اكل,طعام,resto,restaurante,restaurantes,comida,essen,ristorante,ristoranti,trattoria,рестораны,ресторан,еда,lokanta,restoran,yemek,rumah makan,nhà hàng,quán ăn,ร้านอาหาร,餐厅,餐館,餐廳,饭店,レストラン,食堂,식당,맛집,रेस्टोरेंट,रेस्तरां'],
  cafe: ['cafe,cafes,coffee,coffee shop,coffee shops,coffee house,tea house',
    'قهوة,كافيه,كافيهات,مقهى,كوفي,cafeteria,cafeterias,kaffee,caffe,кафе,кофе,кофейня,kahve,kahveci,kopi,warung kopi,cà phê,quán cà phê,ร้านกาแฟ,咖啡,咖啡店,咖啡馆,カフェ,喫茶店,카페,커피'],
  hotel: ['hotel,hotels,motel,motels,hostel,hostels,inn,guest house,guesthouse,place to stay,places to stay,somewhere to stay,accommodation,lodging,resort',
    'فندق,فنادق,شقق مفروشة,auberge,hoteles,hostal,alojamiento,unterkunft,albergo,alberghi,pousada,отель,отели,гостиница,otel,penginapan,khách sạn,nhà nghỉ,โรงแรม,酒店,宾馆,旅馆,飯店,旅館,ホテル,호텔,होटल'],
  money: ['bank,banks,atm,atms,cash,cash machine,cash point,cashpoint,money exchange,currency exchange',
    'بنك,بنوك,صراف,صراف الي,صرافة,banque,distributeur,banco,bancos,cajero,cajero automatico,geldautomat,bankomat,banca,bancomat,caixa eletronico,банк,банкомат,banka,bankamatik,ngân hàng,ธนาคาร,银行,銀行,取款机,은행,बैंक'],
  mosque: ['mosque,mosques,masjid,masjids,prayer room,prayer place,musalla',
    'مسجد,مساجد,جامع,مصلى,mosquee,mezquita,moschee,moschea,mesquita,мечеть,cami,camii,mescit,มัสยิด,清真寺,モスク,모스크,मस्जिद'],
  worship: ['church,churches,temple,temples,synagogue,cathedral,chapel,gurdwara',
    'كنيسة,eglise,iglesia,iglesias,kirche,kirchen,chiesa,chiese,igreja,церковь,храм,kilise,gereja,nhà thờ,chùa,วัด,教堂,教会,神社,寺,교회,मंदिर,mandir'],
  transit: ['station,stations,train,trains,train station,train stations,railway station,metro,metro station,subway,subway station,underground,tube,tram,ferry',
    'محطة,محطة قطار,قطار,مترو,محطة مترو,gare,gares,estacion,estacion de tren,tren,bahnhof,hauptbahnhof,u bahn,s bahn,stazione,stazione ferroviaria,treno,estacao,trem,вокзал,метро,станция,istasyon,tren garı,stasiun,ga tàu,สถานีรถไฟ,สถานี,地铁,地铁站,火车站,车站,捷運,駅,地下鉄,지하철역,지하철,기차역,रेलवे स्टेशन'],
  bus: ['bus,buses,bus stop,bus stops,bus station,bus stations',
    'باص,حافلة,موقف باص,محطة باص,arret de bus,parada de autobus,autobus,bushaltestelle,fermata autobus,onibus,ponto de onibus,автобус,остановка,otobüs,otobüs durağı,durak,halte bus,xe buýt,ป้ายรถเมล์,公交站,公交车站,公車站,バス停,버스정류장,버스'],
  airport: ['airport,airports',
    'مطار,مطارات,aeroport,aeropuerto,aeropuertos,flughafen,aeroporto,luchthaven,аэропорт,аеропорт,havalimanı,havaalanı,bandara,sân bay,สนามบิน,机场,機場,空港,공항,हवाई अड्डा'],
  parking: ['parking,car park,car parks,parking lot,parking lots,parking garage,park and ride',
    'موقف سيارات,مواقف سيارات,مواقف,stationnement,aparcamiento,estacionamiento,parkplatz,parkhaus,parcheggio,estacionamento,парковка,стоянка,otopark,parkir,bãi đậu xe,ที่จอดรถ,停车场,停車場,駐車場,주차장'],
  park: ['park,parks,playground,playgrounds,garden,gardens,beach,beaches',
    'حديقة,حدائق,منتزه,شاطئ,parc,jardin,plage,parque,parques,playa,playas,spielplatz,strand,parco,parchi,spiaggia,praia,парк,пляж,plaj,taman,pantai,công viên,bãi biển,สวนสาธารณะ,公园,公園,海滩,공원'],
  camp: ['camp,camping,campground,campgrounds,campsite,campsites,camp site,rv park,caravan park',
    'مخيم,تخييم,campingplatz,campeggio,acampamento,кемпинг,kamp alanı,露营地,キャンプ場,캠핑장'],
  school: ['school,schools,university,universities,college,colleges',
    'مدرسة,مدارس,جامعة,جامعات,كلية,ecole,ecoles,lycee,universite,escuela,escuelas,colegio,universidad,schule,schulen,universitat,scuola,scuole,universita,escola,universidade,школа,университет,okul,üniversite,sekolah,universitas,trường học,đại học,โรงเรียน,มหาวิทยาลัย,学校,學校,大学,大學,학교,대학교,स्कूल'],
  sight: ['sight,sights,sightseeing,attraction,attractions,tourist attraction,tourist attractions,things to do,landmark,landmarks,viewpoint',
    'معالم,سياحة,sehenswürdigkeiten,sehenswurdigkeiten,atracciones,attrazioni,достопримечательности,gezilecek yerler,景点,観光'],
};
const BY = new Map(), ENGLISH = new Map(), learn = (m, l, g) => { for (const w of l.split(',')) { const f = fold(w); if (!m.has(f)) m.set(f, g); } };
for (const g in WORDS) { learn(ENGLISH, WORDS[g][0], g); learn(BY, WORDS[g][0], g); } for (const g in WORDS) learn(BY, WORDS[g][1], g);
// "nearest hospital near me" asks for a hospital
const BEFORE = /^(?:(?:the|a|an|any|find|show|show me|where is|wheres|nearest|closest|nearby|next|اقرب|أقرب|اين) )+/, AFTER = /(?: (?:near ?me|near ?by|near here|close ?by|to me|close to me|closest to me|around me|around here|here|open now|now|please|in my area|قريب|قريبه|قريب مني|القريبه|بالقرب مني))+$/, OPEN = / (?:near|in|at|by|around|close to|next to|قرب|في)$/; // OPEN: "hospitals near", while the rest is still being typed
// The same for names: "nearest mcdonalds", "where is the shard", "starbucks near me"
export const asked = q => q.replace(/^(?:(?:find|show|show me|where is|where are|wheres|take me to|go to|directions to|navigate to|nearest|closest|nearby|اقرب|اين|وين) )+(?:the )?/, '').replace(/(?: (?:near ?me|near ?by|near here|close ?by|close to me|closest to me|around me|around here|in my area|open now|قريب مني|القريب مني|بالقرب مني))+$/, '') || q;
const bare = q => q.replace(BEFORE, '').replace(AFTER, '') || q;
const exact = q => BY.get(q) || BY.get(q.replace(/^ال/, '')) || (q.length > 4 ? BY.get(q.replace(/e?s$/, '')) || BY.get(q.replace(/s$/, '')) : undefined);
export function slip(a, b, max) { // spelling distance, giving up past max
  if (Math.abs(a.length - b.length) > max) return 9; let p2, p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const c = [i]; let lo = i; for (let j = 1; j <= b.length; j++) { let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1); c[j] = v; if (v < lo) lo = v; } if (lo > max) return 9; p2 = p; p = c; }
  return p[b.length];
}
// Police and fire stations share a group, but whoever types one of them wants that one
const FIRE = 'fire station,fire department,fire brigade,firefighters,firemen,الدفاع المدني,مطافي,pompiers,bomberos,feuerwehr,vigili del fuoco,bombeiros,brandweer,itfaiye'.split(',').map(fold);
const partOf = (group, q) => group !== 'police' ? undefined : FIRE.some(w => w.startsWith(q) || q.startsWith(w)) ? 'Fire station' : 'Police';
// What someone who types this is after: { group, sure } or null. sure: the whole word for it, not the start of one or a near miss
export function wanted(q0) {
  const q = bare(q0.replace(OPEN, '')), plain = /^[\x00-\x7f]*$/.test(q), g = (q.length > 1 || !plain) && exact(q); if (g) return { group: g, part: partOf(g, q), sure: true, q };
  if (q.length >= (plain ? 4 : 3)) { const all = plain ? ENGLISH : BY; // while an English word is being typed, do not think of the other languages
    const hit = new Set(); for (const [w, k] of all) if (w.startsWith(q)) hit.add(k); if (hit.size === 1) return { group: [...hit][0], part: partOf([...hit][0], q), sure: false, q };
    if (!hit.size && q.length > 4) { const max = q.length > 7 ? 2 : 1; let best = max + 1, k = null; for (const [w, x] of all) if (w.length > 4 && w[0] === q[0]) { const d = slip(q, w, max); if (d < best) { best = d; k = x; } } if (k) return { group: k, part: partOf(k, /^fi/.test(q) ? 'fire' : q), sure: false, slip: true, q }; }
  }
  return null;
}
// "hospitals in london", "london hospital" -> [{ group, rest, said, own }]
// said: it can only mean that kind of place in that town (2: close to something). own: the rest can also be its name, as in "london hospital" or "shell petrol station"
const BESIDE = /^(near|around|by|close to|next to|bei|قرب) /, IN = /^(in|near|at|around|by|close to|next to|en|a|au|em|bei|di|в|في|قرب) |^ب(?=ال)/, PLURAL = new Set('مستشفيات,صيدليات,مطاعم,فنادق,بنوك,مساجد,حدائق,محطات وقود,بقالات,كافيهات,عيادات,مدارس,جامعات,حمامات,مواقف,مطارات'.split(',').map(fold));
const many = w => PLURAL.has(w) || (/s$/.test(w) && [w.replace(/s$/, ''), w.replace(/es$/, ''), w.replace(/ies$/, 'y')].some(v => v !== w && BY.has(v)));
export function wantedIn(q) {
  const T = q.split(' '), o = []; if (T.length < 2) return o;
  for (let k = T.length - 1; k > 0; k--) {
    const a = bare(T.slice(0, k).join(' ')), b = T.slice(k).join(' '), rest = b.replace(IN, ''), g = exact(a); if (g && rest) o.push({ group: g, part: partOf(g, a), rest, said: BESIDE.test(b) ? 2 : +(rest !== b || many(a)), own: rest === b });
    const c = T.slice(-k).join(' '), d = T.slice(0, -k).join(' '), h = exact(c); if (h && d) o.push({ group: h, part: partOf(h, c), rest: d, said: +many(c), own: true });
  }
  return o;
}
