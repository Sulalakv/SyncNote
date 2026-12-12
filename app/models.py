from datetime import datetime
from sqlalchemy import DateTime,Integer,String,Text
from sqlalchemy.orm import Mapped,mapped_column
from .database import Base
class Note(Base):
    __tablename__='notes'
    id:Mapped[int]=mapped_column(Integer,primary_key=True,index=True)
    room_id:Mapped[str]=mapped_column(String(80),index=True,nullable=False)
    title:Mapped[str]=mapped_column(String(200),default='Untitled Note',nullable=False)
    content:Mapped[str]=mapped_column(Text,default='',nullable=False)
    updated_by:Mapped[str]=mapped_column(String(80),default='system',nullable=False)
    updated_at:Mapped[datetime]=mapped_column(DateTime,default=datetime.utcnow,onupdate=datetime.utcnow,nullable=False)
