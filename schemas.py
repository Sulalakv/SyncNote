from datetime import datetime
from pydantic import BaseModel,Field
class NoteCreate(BaseModel):
    room_id:str=Field(...,min_length=1,max_length=80)
    title:str=Field(default='Untitled Note',min_length=1,max_length=200)
    content:str=''
class NoteResponse(BaseModel):
    id:int; room_id:str; title:str; content:str; updated_by:str; updated_at:datetime
class NoteUpdate(BaseModel):
    title:str|None=Field(default=None,min_length=1,max_length=200)
    content:str|None=None
    updated_by:str=Field(default='anonymous',min_length=1,max_length=80)
