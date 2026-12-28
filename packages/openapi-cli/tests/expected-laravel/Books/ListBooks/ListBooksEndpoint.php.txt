<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ListBooks;

use Padosoft\OpenApi\Definition\Agent;
use Padosoft\OpenApi\Definition\CursorPagination;
use Padosoft\OpenApi\Definition\Endpoint;
use Padosoft\OpenApi\Definition\EndpointDefinition;
use Padosoft\OpenApi\Tests\Fixtures\Generated\LibraryApi;

final class ListBooksEndpoint implements EndpointDefinition
{
    public static function define(): Endpoint
    {
        return new Endpoint(
            api: LibraryApi::class,
            id: 'books.list',
            method: 'GET',
            path: '/books',
            handler: ListBooksHandler::class,
            input: ListBooksInput::class,
            agent: Agent::read(),
            scopes: ['books:read'],
            querySchema: 'books.list.query.json',
            responses: [200 => 'BookPage.json'],
            pagination: new CursorPagination(cursorParameter: 'cursor', limitParameter: 'limit', nextField: 'next_cursor', defaultLimit: 25, maxLimit: 100),
        );
    }
}
