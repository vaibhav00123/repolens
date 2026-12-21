from flask import Flask
from services.auth import authenticate

app = Flask(__name__)

@app.post("/login")
def login():
    return authenticate("a@b.c")

class SessionStore:
    def save(self, token):
        return token
