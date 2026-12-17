# bench64.mjs's .NET program (Program.cs), built by Microsoft's SDK and run on its runtime:
#   docker build --platform linux/amd64 -t mirage-bench-dotnet tools/bench64-dotnet
FROM mcr.microsoft.com/dotnet/sdk:10.0-alpine AS build
WORKDIR /src
COPY bench.csproj Program.cs ./
RUN dotnet publish bench.csproj -c Release -o /app
FROM mcr.microsoft.com/dotnet/aspnet:10.0-alpine
WORKDIR /app
COPY --from=build /app .
CMD ["dotnet", "bench.dll"]
