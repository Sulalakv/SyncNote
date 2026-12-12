from fastapi.testclient import TestClient
from app.database import Base,engine
from app.main import app
Base.metadata.drop_all(bind=engine); Base.metadata.create_all(bind=engine)
client=TestClient(app)
def test_health():
 r=client.get('/health'); assert r.status_code==200; assert r.json()['status']=='healthy'
def test_create_and_get():
 r=client.post('/api/v1/notes',json={'room_id':'TEST','title':'Team Notes','content':'Hello'}); assert r.status_code==201
 r=client.get('/api/v1/rooms/TEST/note'); assert r.status_code==200 and r.json()['title']=='Team Notes'
def test_duplicate():
 r=client.post('/api/v1/notes',json={'room_id':'TEST','title':'Duplicate'}); assert r.status_code==409
def test_update():
 r=client.put('/api/v1/rooms/TEST/note',json={'title':'Updated','content':'New','updated_by':'Tester'}); assert r.status_code==200 and r.json()['updated_by']=='Tester'
