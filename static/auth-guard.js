window.currentUserProfile = null;

document.addEventListener("DOMContentLoaded", async () => {
    try {
        const client = await window.initializeSupabase();
        const { data, error } = await client.auth.getSession();

        if (error || !data.session) {
            window.location.replace("/login");
            return;
        }

        window.currentSupabaseSession = data.session;

        // Fetch user role & region from public.profiles
        const { data: profile, error: profileError } = await client
            .from("profiles")
            .select("id, email, full_name, role, region")
            .eq("id", data.session.user.id)
            .single();

        if (profileError) {
            console.warn("Could not load user profile, defaulting to user role:", profileError);
        }

        const resolvedProfile = profile || {
            id: data.session.user.id,
            email: data.session.user.email,
            full_name: data.session.user.email?.split("@")[0] || "Beekeeper",
            role: "user",
            region: "Vidarbha"
        };

        window.currentUserProfile = resolvedProfile;

        // Notify script.js that auth + profile are ready
        window.dispatchEvent(new CustomEvent("honeybee:profileReady", { detail: resolvedProfile }));

        client.auth.onAuthStateChange((event, session) => {
            if (!session) {
                window.location.replace("/login");
            } else {
                window.currentSupabaseSession = session;
            }
        });

        const logoutButton = document.getElementById("logout-button");
        if (logoutButton) {
            logoutButton.addEventListener("click", async () => {
                logoutButton.disabled = true;
                const { error: logoutError } = await client.auth.signOut();
                if (logoutError) {
                    logoutButton.disabled = false;
                    alert("Logout failed. Please try again.");
                    return;
                }
                window.location.replace("/login");
            });
        }
    } catch (error) {
        console.error("Authentication initialization failed:", error);
        window.location.replace("/login");
    }
});