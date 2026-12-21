package com.example;
import com.example.UserService;
import java.util.List;
public class UserController {
    private final UserService service = new UserService();
    @GetMapping("/users")
    public List<String> listUsers() { return service.list(); }
}
